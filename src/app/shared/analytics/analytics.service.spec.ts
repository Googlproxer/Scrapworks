import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Dexie } from 'dexie';
import { expectConsoleMessage } from '../../../testing/console-policy';
import {
  ANALYTICS_CLIENT_LOADER,
  ANALYTICS_REPORT_SENDER,
  ANALYTICS_SETTINGS,
  type AnalyticsClient,
  type AnalyticsReportSender,
  type AnalyticsSettings,
} from './analytics-client';
import { AnalyticsErrorHandler } from './analytics-error-handler';
import type { GameDescription } from './analytics-events';
import { AnalyticsService } from './analytics.service';

const settings: AnalyticsSettings = { token: 'token', host: 'https://example.test', version: 'v1' };

const game: GameDescription = {
  context: { playthrough_id: 'run', active_minutes: 12.5, map: 'basin', content_version: 'v7' },
  faultDetails: { last_milestone: 'first_scrap', buildings: 3, graphics_card: 'Card' },
};

describe('AnalyticsService', () => {
  let database: Dexie;
  let client: { [K in keyof AnalyticsClient]: ReturnType<typeof vi.fn<AnalyticsClient[K]>> };
  let load: ReturnType<typeof vi.fn<() => Promise<AnalyticsClient>>>;
  let sendReport: ReturnType<typeof vi.fn<AnalyticsReportSender>>;

  beforeEach(async () => {
    database = new Dexie('ScrapworksSettings');
    database.version(1).stores({ preferences: 'key' });
    await database.table('preferences').delete('analytics');
    client = { capture: vi.fn(), captureError: vi.fn(), stop: vi.fn(), resume: vi.fn() };
    load = vi.fn(async () => client);
    sendReport = vi.fn<AnalyticsReportSender>(async () => undefined);
  });

  afterEach(async () => {
    TestBed.resetTestingModule();
    await database.table('preferences').delete('analytics');
    database.close();
  });

  function create(value: AnalyticsSettings | null = settings): AnalyticsService {
    TestBed.configureTestingModule({
      providers: [
        { provide: ANALYTICS_SETTINGS, useValue: value },
        { provide: ANALYTICS_CLIENT_LOADER, useValue: load },
        { provide: ANALYTICS_REPORT_SENDER, useValue: sendReport },
        { provide: ErrorHandler, useClass: AnalyticsErrorHandler },
      ],
    });
    return TestBed.inject(AnalyticsService);
  }

  /** Lets every queued send finish, including those that should come to nothing. */
  async function settled(analytics: AnalyticsService): Promise<void> {
    await analytics.ready;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  it('neither downloads the platform nor sends anything before the player agrees', async () => {
    const analytics = create();
    analytics.capture('game_started', { start: 'new' });
    analytics.captureError(new Error('early'));
    await settled(analytics);
    expect(analytics.consent()).toBe('unanswered');
    await analytics.setConsent('declined');
    analytics.capture('game_started', { start: 'new' });
    await settled(analytics);
    expect(load).not.toHaveBeenCalled();
    expect((await database.table('preferences').get('analytics')).consent).toBe('declined');
  });

  it('is unavailable without settings, as in every development and test build', async () => {
    const analytics = create(null);
    await analytics.setConsent('allowed');
    analytics.capture('game_started', { start: 'new' });
    await settled(analytics);
    expect(analytics.available).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(await database.table('preferences').get('analytics')).toBeUndefined();
  });

  it('describes the open game with each event and remembers the answer', async () => {
    await create().setConsent('allowed');
    TestBed.resetTestingModule();
    const analytics = create();
    const forget = analytics.describeGame(() => game);
    analytics.capture('research_completed', { technology: 'smelting', source: 'field' });
    analytics.capture('game_started', { start: 'load' }, { outsideGame: true });
    const fault = new Error('fault');
    analytics.captureError(fault);
    forget();
    analytics.capture('game_failed', { stage: 'renderer' });
    await settled(analytics);
    const common = { platform: 'web', game_version: 'v1', team: false };
    expect(client.capture.mock.calls).toEqual([
      [
        'research_completed',
        { ...common, ...game.context, technology: 'smelting', source: 'field' },
      ],
      ['game_started', { ...common, start: 'load' }],
      ['game_failed', { ...common, stage: 'renderer' }],
    ]);
    expect(client.captureError).toHaveBeenCalledExactlyOnceWith(fault, {
      ...common,
      ...game.context,
      ...game.faultDetails,
    });
  });

  it('sends a single requested report without agreeing to anything else', async () => {
    const analytics = create();
    await analytics.setConsent('declined');
    analytics.describeGame(() => game);
    const fault = new Error('fault');
    await analytics.reportOnce(fault);
    expect(sendReport).toHaveBeenCalledExactlyOnceWith(settings, fault, {
      ...{ platform: 'web', game_version: 'v1', team: false },
      ...game.context,
      ...game.faultDetails,
    });
    expect(analytics.consent()).toBe('declined');
    expect(load).not.toHaveBeenCalled();
    sendReport.mockRejectedValue(new Error('offline'));
    await expect(analytics.reportOnce(fault)).rejects.toThrow('offline');
  });

  it('remembers things only while the player shares, and forgets them all afterwards', async () => {
    const analytics = create();

    const add = (value: number[] | undefined) => [...(value ?? []), 1];

    await analytics.remember('list', add);
    expect(await analytics.recall('list')).toBeUndefined();
    await analytics.setConsent('allowed');
    await Promise.all([analytics.remember('list', add), analytics.remember('list', add)]);
    expect(await analytics.recall('list')).toEqual([1, 1]);
    await analytics.setConsent('declined');
    expect(await analytics.recall('list')).toBeUndefined();
  });

  it('stops at once when the player changes their mind, and can start again', async () => {
    const analytics = create();
    await analytics.setConsent('allowed');
    analytics.capture('game_started', { start: 'new' });
    await analytics.setConsent('declined');
    analytics.capture('game_started', { start: 'load' });
    await settled(analytics);
    expect(client.stop).toHaveBeenCalledOnce();
    expect(client.capture).not.toHaveBeenCalledWith('game_started', {
      ...{ platform: 'web', game_version: 'v1', team: false },
      start: 'load',
    });
    await analytics.setConsent('allowed');
    expect(client.resume).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });

  it('honours a refusal given while the platform is still downloading', async () => {
    let finish!: (value: AnalyticsClient) => void;
    load.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const analytics = create();
    const allowing = analytics.setConsent('allowed');
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    analytics.capture('game_started', { start: 'new' });
    const declining = analytics.setConsent('declined');
    await vi.waitFor(() => expect(analytics.consent()).toBe('declined'));
    finish(client);
    await Promise.all([allowing, declining]);
    await settled(analytics);
    expect(client.stop).toHaveBeenCalledOnce();
    expect(client.capture).not.toHaveBeenCalled();
  });

  it('carries on when the platform is blocked', async () => {
    load.mockRejectedValue(new Error('blocked'));
    const analytics = create();
    await analytics.setConsent('allowed');
    analytics.capture('game_started', { start: 'new' });
    analytics.captureError(new Error('fault'));
    await settled(analytics);
    expect(analytics.consent()).toBe('allowed');
    expect(load).toHaveBeenCalledOnce();
  });

  it('reports a repeating fault once and stops after many different ones', async () => {
    const analytics = create();
    await analytics.setConsent('allowed');

    const fault = () => new Error('same');

    for (let count = 0; count < 5; count++) analytics.captureError(fault());
    await settled(analytics);
    expect(client.captureError).toHaveBeenCalledOnce();
    for (let count = 0; count < 40; count++) {
      analytics.captureError(new Error(`fault ${count}`));
      await settled(analytics);
    }
    expect(client.captureError).toHaveBeenCalledTimes(20);
  });

  it('reports faults caught by Angular and uncaught ones in the page', async () => {
    const analytics = create();
    await analytics.setConsent('allowed');
    const handled = new Error('handled');
    expectConsoleMessage('error', 'ERROR', handled);
    TestBed.inject(ErrorHandler).handleError(handled);
    const uncaught = new Error('uncaught');
    // The test runner logs uncaught errors too.
    expectConsoleMessage('error', expect.any(ErrorEvent));
    window.dispatchEvent(new ErrorEvent('error', { error: uncaught }));
    await settled(analytics);
    expect(client.captureError.mock.calls.map(([error]) => error)).toEqual([handled, uncaught]);
  });

  it('marks the team browser from the address and keeps the mark', async () => {
    const address = location.href;
    const marked = new URL(address);
    marked.searchParams.set('team', 'on');
    history.replaceState(null, '', marked);
    try {
      await create().ready;
    } finally {
      history.replaceState(null, '', address);
    }
    TestBed.resetTestingModule();
    const analytics = create();
    await analytics.setConsent('allowed');
    analytics.capture('game_started', { start: 'continue' });
    await settled(analytics);
    expect(client.capture.mock.calls[0][1]).toMatchObject({ team: true });
  });
});
