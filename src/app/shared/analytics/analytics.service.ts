import { DestroyRef, DOCUMENT, inject, Service, signal } from '@angular/core';
import { Dexie } from 'dexie';
import { fromEvent, Subscription } from 'rxjs';
import {
  ANALYTICS_CLIENT_LOADER,
  ANALYTICS_SETTINGS,
  type AnalyticsClient,
} from './analytics-client';
import type { AnalyticsContext, AnalyticsEvents, AnalyticsProperties } from './analytics-events';

export type AnalyticsConsent = 'loading' | 'unanswered' | 'allowed' | 'declined';

interface AnalyticsRecord {
  readonly key: 'analytics';
  readonly consent: 'allowed' | 'declined' | null;
  readonly team: boolean;
}

/** One fault repeating every frame must not use up the month's allowance. */
const MAX_ERRORS_PER_VISIT = 20;

/**
 * Sends gameplay events and error reports for players who agreed to it. Nothing here may throw or
 * hold the game up: a blocked, offline or missing platform only means that nothing is recorded.
 */
@Service()
export class AnalyticsService {
  private readonly settings = inject(ANALYTICS_SETTINGS);
  private readonly loadClient = inject(ANALYTICS_CLIENT_LOADER);
  private readonly document = inject(DOCUMENT);
  private readonly consentValue = signal<AnalyticsConsent>('loading');
  private readonly teamValue = signal(false);
  private readonly errorValue = signal<string | null>(null);
  private readonly lifetime = new Subscription();
  private readonly reported = new Set<string>();
  private context: () => AnalyticsContext | null = () => null;
  private client?: Promise<AnalyticsClient | null>;
  private stopped = false;

  /** Whether this build can send anything, and so whether to ask the player at all. */
  public readonly available = this.settings !== null;
  public readonly consent = this.consentValue.asReadonly();
  /** This browser belongs to the team, so its play is kept out of player figures. */
  public readonly team = this.teamValue.asReadonly();
  public readonly error = this.errorValue.asReadonly();
  public readonly ready: Promise<void>;

  public constructor() {
    this.ready = this.available ? this.load() : Promise.resolve();
    if (this.available) this.watchUncaughtErrors();
    inject(DestroyRef).onDestroy(() => this.lifetime.unsubscribe());
  }

  /** Describes the open game. The returned function removes the description again. */
  public describeGame(context: () => AnalyticsContext | null): () => void {
    this.context = context;
    return () => {
      if (this.context === context) this.context = () => null;
    };
  }

  public capture<K extends keyof AnalyticsEvents>(event: K, properties: AnalyticsEvents[K]): void {
    this.send((client, common) => client.capture(event, { ...common, ...properties }));
  }

  /** Reports a fault once per visit, however often it repeats. */
  public captureError(error: unknown): void {
    if (!this.available) return;
    const key = faultKey(error);
    if (this.reported.has(key) || this.reported.size >= MAX_ERRORS_PER_VISIT) return;
    this.send((client, common) => {
      // Marked here, so a fault from before the player agreed can still be reported afterwards.
      if (this.reported.has(key)) return;
      this.reported.add(key);
      client.captureError(error, common);
    });
  }

  public async setConsent(consent: 'allowed' | 'declined'): Promise<void> {
    if (!this.available) return;
    await this.ready;
    this.consentValue.set(consent);
    await this.store();
    const client = await (consent === 'allowed' ? this.connect() : this.client);
    // The answer may have changed again while the client was loading.
    const stop = this.consentValue() !== 'allowed';
    if (!client || stop === this.stopped) return;
    this.stopped = stop;
    if (stop) client.stop();
    else client.resume();
  }

  private send(work: (client: AnalyticsClient, common: AnalyticsProperties) => void): void {
    if (!this.available) return;
    const common = this.commonProperties();
    void this.ready
      .then(() => (this.consentValue() === 'allowed' ? this.connect() : null))
      .then((client) => {
        if (client && this.consentValue() === 'allowed')
          work(client, { ...common, team: this.teamValue() });
      })
      .catch(() => undefined);
  }

  private connect(): Promise<AnalyticsClient | null> {
    // A failed download is not retried: it usually means that the player blocks trackers.
    return (this.client ??= this.loadClient(this.settings!).catch(() => null));
  }

  private commonProperties(): AnalyticsProperties {
    let game: AnalyticsContext | null = null;
    try {
      game = this.context();
    } catch {
      // A broken game must still be able to report why.
    }
    return { platform: 'web', game_version: this.settings!.version, ...game };
  }

  private watchUncaughtErrors(): void {
    const view = this.document.defaultView;
    if (!view) return;
    this.lifetime.add(
      fromEvent<ErrorEvent>(view, 'error').subscribe(({ error }) => {
        // Failed resources and other sites' scripts carry no error to act on.
        if (error) this.captureError(error);
      }),
    );
    this.lifetime.add(
      fromEvent<PromiseRejectionEvent>(view, 'unhandledrejection').subscribe(({ reason }) => {
        if (reason) this.captureError(reason);
      }),
    );
  }

  private async load(): Promise<void> {
    let record: AnalyticsRecord | undefined;
    try {
      record = await this.access((database) => database.table('preferences').get('analytics'));
    } catch {
      // Unreadable storage counts as no answer, so nothing is sent.
    }
    this.teamValue.set(record?.team === true);
    const consent = record?.consent;
    this.consentValue.set(consent === 'allowed' || consent === 'declined' ? consent : 'unanswered');
    // `?team=on` marks this browser as ours and `?team=off` clears the mark.
    const team = new URLSearchParams(this.document.location.search).get('team');
    if (team === 'on' || team === 'off') {
      this.teamValue.set(team === 'on');
      await this.store();
    }
  }

  private async store(): Promise<void> {
    const consent = this.consentValue();
    const record: AnalyticsRecord = {
      key: 'analytics',
      consent: consent === 'allowed' || consent === 'declined' ? consent : null,
      team: this.teamValue(),
    };
    try {
      await this.access((database) => database.table('preferences').put(record));
      this.errorValue.set(null);
    } catch {
      this.errorValue.set('Your choice could not be saved, so it only lasts for this visit.');
    }
  }

  /** Shares the preference store, never the gameplay-save database. */
  private async access<T>(operation: (database: Dexie) => PromiseLike<T>): Promise<T> {
    const database = new Dexie('ScrapworksSettings');
    database.version(1).stores({ preferences: 'key' });
    try {
      return await operation(database);
    } finally {
      database.close();
    }
  }
}

function faultKey(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // The first frame separates faults that share a message.
  const frame = error.stack?.split('\n').find((line) => /:\d+:\d+/.test(line)) ?? '';
  return `${error.name}: ${error.message} ${frame.trim()}`;
}
