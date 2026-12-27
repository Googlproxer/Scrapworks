import { fromEvent, Subscription } from 'rxjs';
import { frameBuffers } from '@core/frame-buffers';
import type { PackedSave } from '@contracts/save';
import type { WorldDefinition } from '@contracts/world';
import type {
  SaveFollow,
  SaveFrame,
  SaveWorkerReply,
  SaveWorkerRequest,
} from '@contracts/save-frame';

/** Turns the frames of one session into saved worlds, away from the simulation and the page. */
export interface SavePacker {
  /** Set when the packer lost what it was sent. A new one needs a complete frame. */
  readonly failed: boolean;
  follow(follow: SaveFollow): void;
  save(frame: SaveFrame): Promise<PackedSave>;
  /** The session has ended. A save already being packed still finishes. */
  retire(): void;
}

export class WorkerSavePacker implements SavePacker {
  private readonly subscriptions = new Subscription();
  private readonly pending = new Map<
    number,
    {
      resolve: (saved: PackedSave) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private serial = 0;
  private retired = false;
  private stopped = false;
  public failed = false;
  /** Packing a million-entity world is slow, but later saves wait for it, so it must end. */
  public timeoutMs = 180000;

  public constructor(
    definition: WorldDefinition,
    private readonly worker = new Worker(new URL('../workers/save.worker', import.meta.url), {
      type: 'module',
      name: 'scrapworks-save',
    }),
  ) {
    this.subscriptions.add(
      fromEvent<MessageEvent<SaveWorkerReply>>(worker, 'message').subscribe(({ data }) => {
        const pending = this.pending.get(data.id);
        this.pending.delete(data.id);
        clearTimeout(pending?.timer);
        if ('saved' in data) pending?.resolve(data.saved);
        else {
          pending?.reject(new Error(data.error));
          this.fail(new Error(data.error));
        }
        this.stopWhenIdle();
      }),
    );
    this.subscriptions.add(
      fromEvent<ErrorEvent>(worker, 'error').subscribe((event) => {
        event.preventDefault();
        this.fail(new Error(event.message || 'The save worker failed.'));
      }),
    );
    this.subscriptions.add(
      fromEvent(worker, 'messageerror').subscribe(() =>
        this.fail(new Error('The save worker could not read a message.')),
      ),
    );
    this.post({ kind: 'start', definition });
  }

  private post(request: SaveWorkerRequest, transfer: ArrayBuffer[] = []): void {
    this.worker.postMessage(request, transfer);
  }

  public follow(follow: SaveFollow): void {
    if (this.stopped) return;
    this.post({ kind: 'follow', follow }, [follow.buffer as ArrayBuffer]);
  }

  public save(frame: SaveFrame): Promise<PackedSave> {
    if (this.stopped) return Promise.reject(new Error('The save worker has stopped.'));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new Error('The save worker took too long.')),
        this.timeoutMs,
      );
      this.pending.set(id, { resolve, reject, timer });
      this.post({ kind: 'save', id, frame }, frameBuffers(frame));
    });
  }

  public retire(): void {
    this.retired = true;
    this.stopWhenIdle();
  }

  private stopWhenIdle(): void {
    if (this.retired && !this.pending.size) this.stop();
  }

  private fail(error: Error): void {
    this.failed = true;
    this.stop();
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }

  private stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.subscriptions.unsubscribe();
    this.worker.terminate();
  }
}
