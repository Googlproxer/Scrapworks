import { DestroyRef, DOCUMENT, inject, InjectionToken, Service, signal } from '@angular/core';
import { filter, firstValueFrom, from, fromEvent, merge, race, Subscription, timer } from 'rxjs';
import type { PublishedVersion } from '@contracts/published-version';
import { environment } from '@environments/environment';
import { readPublishedVersion } from '../../../persistence/published-version';
import { keepStartRequest, takeStartRequest, type StartRequest } from './start-request';

/** Null in development and in builds made without a version, which then never look for another. */
export const BUILD_VERSION = new InjectionToken<string | null>('Build version', {
  factory: () => (environment.dev ? null : (environment.version ?? null)),
});

export const PUBLISHED_VERSION_REQUEST = new InjectionToken<() => Promise<unknown>>(
  'Published version request',
  {
    factory: () => {
      const document = inject(DOCUMENT);
      return async () => {
        const url = new URL('version.json', document.baseURI);
        const response = await fetch(url, { cache: 'no-store' });
        return response.ok ? response.json() : null;
      };
    },
  },
);

export const PAGE_RELOAD = new InjectionToken<() => void>('Page reload', {
  factory: () => {
    const document = inject(DOCUMENT);
    return () => document.defaultView?.location.reload();
  },
});

const CHECK_EVERY_MS = 10 * 60_000;
/** An answer this recent is used as it is when a tab is looked at again or a game is started. */
const RECENT_MS = 60_000;
/** Starting a game never waits longer than this for an answer. */
const ANSWER_WITHIN_MS = 3_000;

/** Notices when a newer version of the game has been published, and moves the page to it. */
@Service()
export class UpdateService {
  private readonly version = inject(BUILD_VERSION);
  private readonly request = inject(PUBLISHED_VERSION_REQUEST);
  private readonly reload = inject(PAGE_RELOAD);
  private readonly document = inject(DOCUMENT);
  private readonly availableValue = signal<PublishedVersion | null>(null);
  private readonly reloadingValue = signal(false);
  private readonly lifetime = new Subscription();
  private checking?: Promise<void>;
  private checkedAt = -Infinity;

  /** The newer version, once one has been seen. */
  public readonly available = this.availableValue.asReadonly();
  /** The page is about to be replaced. */
  public readonly reloading = this.reloadingValue.asReadonly();
  /** The game that was chosen before this page was reloaded. */
  public readonly requested = this.takeRequest();

  public constructor() {
    if (!this.version) return;
    const shown = fromEvent(this.document, 'visibilitychange').pipe(filter(() => !this.recent));
    this.lifetime.add(
      merge(timer(0, CHECK_EVERY_MS), shown)
        .pipe(filter(() => !this.document.hidden))
        .subscribe(() => void this.check()),
    );
    inject(DestroyRef).onDestroy(() => this.lifetime.unsubscribe());
  }

  /** Never rejects: being offline, or on a host without the file, only means no update is seen. */
  public check(): Promise<void> {
    return (this.checking ??= this.read().finally(() => (this.checking = undefined)));
  }

  /** The newer version, if there is one, after making sure that the answer is recent. */
  public async findNewer(): Promise<PublishedVersion | null> {
    if (this.version && !this.recent)
      await firstValueFrom(race(from(this.check()), timer(ANSWER_WITHIN_MS)), {
        defaultValue: undefined,
      });
    return this.available();
  }

  /** Lets the new page start the game that was picked here. Returns false, without reloading, if the browser cannot carry the request across. */
  public reloadAndStart(request: StartRequest): boolean {
    try {
      keepStartRequest(this.document.defaultView!.sessionStorage, request);
    } catch {
      return false;
    }
    this.reloadingValue.set(true);
    this.reload();
    return true;
  }

  private get recent(): boolean {
    return performance.now() - this.checkedAt < RECENT_MS;
  }

  private async read(): Promise<void> {
    try {
      const published = readPublishedVersion(await this.request());
      if (!published) return;
      this.checkedAt = performance.now();
      if (published.version !== this.version) this.availableValue.set(published);
    } catch {
      // Tried again later.
    }
  }

  private takeRequest(): StartRequest | null {
    try {
      const storage = this.document.defaultView?.sessionStorage;
      return storage ? takeStartRequest(storage) : null;
    } catch {
      return null;
    }
  }
}
