import { Subject } from 'rxjs';
import type { PackedSave, SavedWorld } from '@contracts/save';
import type { RuntimeEvent, SessionEvent } from '@contracts/session-event';
import type { GameTickContext, GameTickHandler } from '@contracts/game-tick';
import type {
  CommandAcknowledgement,
  Inspection,
  RuntimeReply,
  RuntimeRequest,
  RuntimeRequestBody,
  SequencedCommand,
  SimulationCapture,
  SimulationInput,
} from '@contracts/simulation';
import type { DriveInput } from '@contracts/vehicle';
import {
  MAX_DETAIL_SUBSCRIPTIONS,
  MAX_PENDING_COMMANDS,
  MAX_PENDING_SESSION_EVENTS,
  assertRuntimeReply,
  requireInvariant as check,
} from '@contracts/simulation';
import type { WorldCommand, WorldDefinition, WorldView } from '@contracts/world';
import type { SimulationPort, SimulationPortFactory } from './port';
import { WorkerSimulationPort } from './worker-port';
import type { SavePacker } from './save-packer';
import type { SaveFollow } from '@contracts/save-frame';
import { PresentationCache, PublicationGapError } from './presentation-cache';

export interface SessionOptions {
  developerFixture?: boolean;
  freezeViews?: boolean;
  portFactory?: SimulationPortFactory;
  capture?: SimulationCapture;
  /** Resume a durable player save; `capture` resumes a session with its command ledger. */
  saved?: SavedWorld;
  onFailure?: (error: Error) => void;
}

interface Registration {
  handler: GameTickHandler;
  order: number;
  serial: number;
  after: number;
  active: boolean;
}

let nextGeneration = 0;

/** Application coordinator; the production graph imports no simulation implementation. */
export class GameSession {
  public readonly ready: Promise<void>;
  public readonly generation = ++nextGeneration;
  private readonly cache: PresentationCache;
  private readonly eventSource = new Subject<SessionEvent>();
  public readonly events$ = this.eventSource.asObservable();
  private eventBuffer: RuntimeEvent[] = [];
  private lastEvent = 0;

  public get populationSize(): number {
    return this.cache.size;
  }

  public get publication(): number {
    return this.cache.version;
  }

  private stateRevisionValue = 0;

  public get stateRevision(): number {
    return this.stateRevisionValue;
  }

  private readonly acknowledgementValues: CommandAcknowledgement[] = [];

  public get acknowledgements(): readonly CommandAcknowledgement[] {
    return this.acknowledgementValues;
  }

  public maxPendingSteps = 0;
  public droppedSeconds = 0;
  public appliedInput = 0;
  private readonly port: SimulationPort;
  private packer?: SavePacker;
  private packerLost = false;
  private readonly unsubscribeFailure?: () => void;
  private requestSerial = 0;
  private revision = 0;
  private nextCommand = 0;
  private commands: SequencedCommand[] = [];
  private movement: SimulationInput = { x: 0, z: 0, sprint: false };
  private inputSerial = 0;
  private runtimePending = 0;
  private elapsed = 0;
  private outstanding = 0;
  private advancing?: Promise<void>;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly registrations = new Set<Registration>();
  private readonly detailListeners = new Map<string, Set<(value: Inspection | null) => void>>();
  private watching = false;
  private watchDirty = false;
  private notifications: number[] = [];
  private draining = false;
  private handlerSerial = 0;
  private paused = false;
  private disposed = false;
  private capturing = false;
  private holds = 0;
  private restoring = false;
  private captureCommands: SequencedCommand[] = [];
  /** Commands that the next activity request reports as cancelled. */
  private cancelled: SequencedCommand[] = [];
  /** The activity request in flight. Changes meanwhile wait, and only the latest is sent. */
  private signalling?: Promise<void>;
  private signalDue = false;
  private failure?: Error;
  private initialized = false;
  private resynchronizing?: Promise<void>;
  public readonly definition: WorldDefinition;
  private readonly options: SessionOptions;

  constructor(definition: WorldDefinition, options: SessionOptions = {}) {
    this.definition = definition;
    this.restoring = !!options.saved;
    this.cache = new PresentationCache(options.freezeViews);
    this.options = { developerFixture: options.developerFixture, onFailure: options.onFailure };
    this.port = (options.portFactory ?? (() => new WorkerSimulationPort()))();
    this.unsubscribeFailure = this.port.subscribeFailure?.((error) => this.fail(error));
    try {
      // Commands can be queued before the worker's readiness reply arrives.
      this.nextCommand = options.capture?.ledger.accepted ?? 0;
      const result = this.request({
        operation: 'initialize',
        definition,
        developerFixture: options.developerFixture,
        capture: options.capture,
        saved: options.saved,
      });
      this.ready = Promise.resolve(result).then(
        () => {
          this.initialized = true;
          this.updateWatch();
        },
        (error: unknown) => {
          this.fail(error);
          throw error;
        },
      );
      // Inline controls are immediately usable, without a Promise on their tick path.
      if (!(result instanceof Promise)) this.initialized = true;
    } catch (error) {
      this.fail(error);
      this.ready = Promise.reject(this.failure);
    }
    void this.ready.catch(() => undefined);
  }

  public get failed(): boolean {
    return !!this.failure;
  }

  public get error(): Error | undefined {
    return this.failure;
  }

  public get isReady(): boolean {
    return this.initialized && !this.failed && !this.disposed;
  }

  public get pendingSteps(): number {
    return this.outstanding;
  }

  public get activityRevision(): number {
    return this.revision;
  }

  public get submittedInput(): number {
    return this.inputSerial;
  }

  public get hasPendingInput(): boolean {
    return (
      this.commands.length > 0 ||
      this.captureCommands.length > 0 ||
      this.cancelled.length > 0 ||
      this.outstanding > 0 ||
      this.runtimePending > 0
    );
  }

  /** Local credit barrier: preserve the worker's jobs, queues and paused state for rollback. */
  public hold(): () => void {
    this.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      this.elapsed = 0;
      this.movement = { x: 0, z: 0, sprint: false };
    };
  }

  public get view(): WorldView {
    const view: { -readonly [K in keyof WorldView]: WorldView[K] } = structuredClone(
      this.readView(),
    );
    delete view.publication;
    delete view.worldGeneration;
    delete view.changes;
    delete view.endpoints;
    return view;
  }

  public get current(): WorldView {
    return this.view;
  }

  public readView(): WorldView {
    return this.cache.read();
  }

  private consume(reply: RuntimeReply): RuntimeReply {
    check(
      !this.disposed && reply.protocol === 2 && reply.generation === this.generation,
      'Stale/disposed session reply',
    );
    check(reply.ok, reply.error ?? 'Simulation failed');
    if (reply.follow) this.follow(reply.follow);
    this.stateRevisionValue = Math.max(this.stateRevisionValue, reply.stateRevision);
    this.nextCommand = Math.max(this.nextCommand, reply.ledger.accepted);
    this.runtimePending = reply.ledger.accepted - reply.ledger.applied - reply.ledger.cancelled;
    this.appliedInput = reply.appliedInput;
    for (const ack of reply.acknowledgements) {
      this.acknowledgementValues.push(ack);
      if (this.acknowledgementValues.length > MAX_PENDING_COMMANDS)
        this.acknowledgementValues.shift();
    }
    check(
      reply.events.length + this.eventBuffer.length <= MAX_PENDING_SESSION_EVENTS,
      'Session event overflow',
    );
    for (const value of reply.events) {
      check(
        Number.isSafeInteger(value.id) &&
          value.id > 0 &&
          Number.isSafeInteger(value.tick) &&
          value.tick >= 0,
        'Invalid session event',
      );
      if (value.id > this.lastEvent && !this.eventBuffer.some((pending) => pending.id === value.id))
        this.eventBuffer.push(value);
    }
    if (reply.packet) {
      try {
        this.cache.apply(reply.packet, this.generation);
      } catch (error) {
        if (!(error instanceof PublicationGapError) || this.resynchronizing) throw error;
        // A missing delta requests one bounded full publication. Do not deliver
        // summaries against a stale base or submit more credits until it arrives.
        this.notifications = [];
        this.resynchronizing = Promise.resolve()
          .then(async () => {
            await this.request({ operation: 'resync' });
          })
          .catch((cause: unknown) => this.fail(cause))
          .finally(() => {
            this.resynchronizing = undefined;
          });
        return reply;
      }
    }
    if (reply.watch) this.cache.replaceDetails(reply.watch, reply.details ?? []);
    if (reply.revision === this.revision && !this.paused) {
      check(
        this.notifications.length + reply.completedTicks.length <= 5,
        'Unbounded completion queue',
      );
      this.notifications.push(...reply.completedTicks);
    }
    if (reply.packet || reply.watch)
      for (const [id, listeners] of this.detailListeners) {
        const value = this.cache.detail(id) ?? null;
        for (const listener of listeners) listener(value ? structuredClone(value) : null);
      }
    if (this.cache.version) {
      const available = this.eventBuffer;
      this.eventBuffer = [];
      for (const value of available) {
        check(value.tick <= this.readView().tick, 'Event ahead of publication');
        if (this.disposed || this.failed) break;
        this.lastEvent = value.id;
        this.eventSource.next({ ...value, generation: this.generation });
      }
    }
    return reply;
  }

  private request(body: RuntimeRequestBody): RuntimeReply | Promise<RuntimeReply> {
    check(!this.disposed, 'Disposed session');
    const request: RuntimeRequest = {
      ...body,
      protocol: 2,
      id: ++this.requestSerial,
      generation: this.generation,
      revision: this.revision,
    };
    const value = this.port.send(request);

    const accept = (reply: unknown) => {
      assertRuntimeReply(reply);
      check(
        reply.id === request.id &&
          reply.operation === request.operation &&
          reply.revision === request.revision,
        'Mismatched session reply',
      );
      return this.consume(reply);
    };

    if (!(value instanceof Promise)) return accept(value);
    const pending = value.then(accept);
    this.pending.add(pending);
    void pending.then(
      () => this.pending.delete(pending),
      () => this.pending.delete(pending),
    );
    return pending;
  }

  private fail(cause: unknown): void {
    if (this.failure || this.disposed) return;
    this.failure = cause instanceof Error ? cause : new Error(String(cause));
    this.elapsed = 0;
    this.outstanding = 0;
    this.commands = [];
    this.captureCommands = [];
    this.cancelled = [];
    this.notifications = [];
    this.eventBuffer = [];
    this.port.dispose();
    this.packer?.retire();
    this.options.onFailure?.(this.failure);
  }

  public registerCompletedTickHandler(handler: GameTickHandler, order = 0): () => void {
    check(Number.isFinite(order), 'Game tick order must be finite.');
    const registration: Registration = {
      handler,
      order,
      serial: this.handlerSerial++,
      after: this.cache.version ? this.readView().tick : 0,
      active: true,
    };
    this.registrations.add(registration);
    return () => {
      registration.active = false;
      this.registrations.delete(registration);
    };
  }

  public flushCompleted(): void {
    if (this.paused || this.disposed || this.failed) {
      this.notifications = [];
      return;
    }
    check(!this.draining, 'A presentation notification cannot recursively drain its session.');
    const revision = this.revision;
    const ticks = this.notifications;
    this.notifications = [];
    this.draining = true;
    try {
      for (const tick of ticks) {
        const view = this.readView();
        const context: GameTickContext = Object.freeze({
          tick,
          deltaSeconds: 0.05,
          phase: 'completed',
          generation: this.generation,
          publishedTick: view.tick,
          publication: this.cache.version,
        });
        for (const r of [...this.registrations].sort(
          (a, b) => a.order - b.order || a.serial - b.serial,
        )) {
          if (r.active && tick > r.after) r.handler(context);
          if (this.disposed || this.paused || revision !== this.revision) return;
        }
      }
    } catch (error) {
      this.fail(error);
      throw error;
    } finally {
      this.draining = false;
    }
  }

  public advance(seconds: number): void {
    if (
      this.paused ||
      this.holds > 0 ||
      !Number.isFinite(seconds) ||
      seconds <= 0 ||
      !this.initialized ||
      this.disposed
    )
      return;
    if (this.failure) throw this.failure;
    check(!this.draining, 'A completed tick cannot recursively advance its session.');
    const limit = Math.max(0, 0.25 - this.outstanding * 0.05);
    this.droppedSeconds += Math.max(0, this.elapsed + seconds - limit);
    this.elapsed = Math.min(limit, this.elapsed + seconds);
    this.maxPendingSteps = Math.max(this.maxPendingSteps, this.elapsed / 0.05 + this.outstanding);
    if (this.advancing || this.capturing || this.resynchronizing || this.signalDue) return;
    const steps = Math.min(5, Math.floor((this.elapsed + 1e-10) / 0.05));
    if (!steps) return;
    // Started with play, not with the first save: publishing a newer version of the game removes
    // the packer's script, and a game that is already open must still be able to save.
    if (!this.packerLost) this.packer ??= this.port.createPacker?.(this.definition);
    this.elapsed = Math.max(0, this.elapsed - steps * 0.05);
    this.outstanding = steps;
    const commands = this.commands;
    this.commands = [];
    try {
      const reply = this.request({
        operation: 'advance',
        steps,
        input: this.movement,
        inputSequence: ++this.inputSerial,
        commands,
      });
      this.restoring = false;
      if (reply instanceof Promise)
        this.advancing = reply
          .then(() => undefined)
          .catch((error: unknown) => this.fail(error))
          .finally(() => {
            this.outstanding = 0;
            this.advancing = undefined;
          });
      else this.outstanding = 0;
    } catch (error) {
      this.outstanding = 0;
      this.fail(error);
      throw error;
    }
  }

  public setMovement(
    direction: { readonly x: number; readonly z: number; readonly drive?: DriveInput },
    sprint = false,
  ): void {
    if (this.paused || this.failed || this.disposed) return;

    const axis = (value: number) => (Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0);

    this.movement = {
      x: Number.isFinite(direction.x) ? direction.x : 0,
      z: Number.isFinite(direction.z) ? direction.z : 0,
      sprint,
      ...(direction.drive
        ? {
            drive: { throttle: axis(direction.drive.throttle), steer: axis(direction.drive.steer) },
          }
        : {}),
    };
  }

  private activity(): void {
    this.revision++;
    this.elapsed = 0;
    this.notifications = [];
    this.movement = { x: 0, z: 0, sprint: false };
    this.cancelled.push(...this.captureCommands, ...this.commands);
    this.captureCommands = [];
    this.commands = [];
    if (this.failed || this.disposed) return;
    if (this.signalling) {
      this.signalDue = true;
      return;
    }
    try {
      this.signalActivity();
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  private signalActivity(): void {
    const commands = this.cancelled;
    this.cancelled = [];
    this.signalDue = false;
    const result = this.request({
      operation: 'activity',
      active: !this.paused,
      commands,
      preserveWork: this.restoring,
    });
    if (!(result instanceof Promise)) return;
    this.signalling = result
      .then(() => {
        this.signalling = undefined;
        if (this.signalDue && !this.failed && !this.disposed) this.signalActivity();
      })
      .catch((error: unknown) => {
        this.signalling = undefined;
        this.fail(error);
      });
  }

  public setPaused(paused: boolean): void {
    if (this.holds) return;
    if (this.paused === paused) return;
    this.paused = paused;
    this.activity();
  }

  public pause(paused = true): void {
    this.setPaused(paused);
  }

  public clearInput(): void {
    if (this.holds) return;
    this.activity();
  }

  public resetTiming(): void {
    if (this.holds) return;
    this.activity();
  }

  public enqueue(command: WorldCommand): number | null {
    if (this.paused || this.holds || this.failed || this.disposed) return null;
    check(
      this.commands.length + this.cancelled.length < MAX_PENDING_COMMANDS,
      'Host command backpressure',
    );
    const sequence = ++this.nextCommand;
    this.commands.push({ sequence, command: structuredClone(command) });
    return sequence;
  }

  public async settled(): Promise<void> {
    await this.ready;
    while (this.pending.size || this.advancing || this.resynchronizing || this.signalling)
      await Promise.all([
        ...this.pending,
        ...(this.advancing ? [this.advancing] : []),
        ...(this.resynchronizing ? [this.resynchronizing] : []),
        ...(this.signalling ? [this.signalling] : []),
      ]);
  }

  public async capture(): Promise<SimulationCapture> {
    const reply = await this.atBoundary('capture');
    check(reply.capture, 'Missing capture');
    return reply.capture;
  }

  /**
   * Copy the settled world, then pack it while play goes on. This resolves once the copy is taken,
   * and `packed` finishes even if the session ends first. Queued commands stay with the session.
   */
  public async save(): Promise<{ readonly packed: Promise<PackedSave> }> {
    this.replaceFailedPacker();
    const restart = this.packerLost;
    const reply = await this.atBoundary('save', restart);
    check(reply.frame, 'Missing save frame');
    if (restart) this.packerLost = false;
    this.packer ??= this.port.createPacker?.(this.definition);
    check(this.packer, 'This session cannot be saved.');
    return { packed: this.packer.save(reply.frame) };
  }

  /** A failed packer lost the parts it held, so the next save sends everything to a new one. */
  private replaceFailedPacker(): void {
    if (!this.packer?.failed) return;
    this.packer = undefined;
    this.packerLost = true;
  }

  private follow(follow: SaveFollow): void {
    this.replaceFailedPacker();
    if (this.packerLost) return;
    this.packer ??= this.port.createPacker?.(this.definition);
    this.packer?.follow(follow);
  }

  private async atBoundary(operation: 'capture' | 'save', restart = false): Promise<RuntimeReply> {
    check(!this.capturing && !this.failed, 'Capture unavailable');
    this.capturing = true;
    // Commands arriving after this boundary remain in the host queue.
    this.captureCommands = this.commands;
    this.commands = [];
    try {
      await this.settled();
      const commands = this.captureCommands;
      this.captureCommands = [];
      if (commands.length) await this.request({ operation: 'advance', steps: 0, commands });
      return await this.request(
        operation === 'save' ? { operation, ...(restart ? { restart } : {}) } : { operation },
      );
    } catch (error) {
      this.fail(error);
      throw error;
    } finally {
      this.capturing = false;
    }
  }

  public async resynchronize(): Promise<void> {
    await this.settled();
    await this.request({ operation: 'resync' });
    this.notifications = [];
  }

  public async inspect(id: string): Promise<Inspection | null> {
    await this.ready;
    const reply = await this.request({ operation: 'inspect', watch: [id] });
    return reply.details?.find((d) => d.id === id) ?? null;
  }

  public subscribeDetails(id: string, listener: (value: Inspection | null) => void): () => void {
    const listeners = this.detailListeners.get(id) ?? new Set();
    check(
      this.detailListeners.has(id) || this.detailListeners.size < MAX_DETAIL_SUBSCRIPTIONS,
      'Detail subscription limit',
    );
    listeners.add(listener);
    this.detailListeners.set(id, listeners);
    this.watchDirty = true;
    this.updateWatch();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.detailListeners.delete(id);
      this.watchDirty = true;
      this.updateWatch();
    };
  }

  private updateWatch(): void {
    if (this.watching || !this.watchDirty || !this.initialized || this.disposed || this.failed)
      return;
    this.watching = true;
    this.watchDirty = false;
    const watch = [...this.detailListeners.keys()];

    const finish = (): void => {
      this.watching = false;
      if (this.watchDirty) queueMicrotask(() => this.updateWatch());
    };

    try {
      const r = this.request({ operation: 'watch', watch });
      if (r instanceof Promise)
        void r.then(finish, (error: unknown) => {
          finish();
          this.fail(error);
        });
      else finish();
    } catch (error) {
      finish();
      this.fail(error);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.eventBuffer = [];
    this.eventSource.complete();
    this.unsubscribeFailure?.();
    this.port.dispose();
    this.packer?.retire();
    this.cache.dispose();
    this.registrations.clear();
    this.detailListeners.clear();
    this.notifications = [];
    this.commands = [];
    this.captureCommands = [];
    this.cancelled = [];
    this.elapsed = this.outstanding = 0;
  }
}
