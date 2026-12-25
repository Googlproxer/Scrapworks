import { TestBed } from '@angular/core/testing';
import {
  BUILD_VERSION,
  PAGE_RELOAD,
  PUBLISHED_VERSION_REQUEST,
  UpdateService,
} from './update.service';

const published = (version: string) => ({
  version,
  saves: { schemas: [3], contentVersions: ['a'], physicsVersion: '1', mapKey: 'map' },
});

describe('UpdateService', () => {
  const request = vi.fn<() => Promise<unknown>>();
  const reload = vi.fn();
  let hidden: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    request.mockReset().mockResolvedValue(published('one'));
    reload.mockReset();
    hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  function setup(version: string | null = 'one') {
    TestBed.configureTestingModule({
      providers: [
        { provide: BUILD_VERSION, useValue: version },
        { provide: PUBLISHED_VERSION_REQUEST, useValue: request },
        { provide: PAGE_RELOAD, useValue: reload },
      ],
    });
    return TestBed.inject(UpdateService);
  }

  it('looks when the page opens and every ten minutes, and never reloads by itself', async () => {
    const updates = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledOnce();
    expect(updates.available()).toBeNull();
    request.mockResolvedValue(published('two'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(updates.available()?.version).toBe('two');
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves hidden tabs alone and looks when they are shown again', async () => {
    setup();
    await vi.advanceTimersByTimeAsync(0);
    hidden.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(request).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('never looks from a build without a version', async () => {
    const updates = setup(null);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(await updates.findNewer()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('asks again before a game starts, but does not wait for a slow answer', async () => {
    const updates = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(await updates.findNewer()).toBeNull();
    expect(request).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    request.mockResolvedValue(published('two'));
    expect((await updates.findNewer())?.version).toBe('two');

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    request.mockReturnValue(new Promise(() => undefined));
    const slow = updates.findNewer();
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await slow)?.version).toBe('two');
  });

  it('treats a failed or unreadable answer as no update', async () => {
    request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('<h1>404</h1>');
    const updates = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(await updates.findNewer()).toBeNull();
    expect(updates.available()).toBeNull();
  });

  it('hands the chosen game to the reloaded page', () => {
    const updates = setup();
    expect(updates.requested).toBeNull();
    expect(updates.reloadAndStart({ start: 'load', token: 'save-1' })).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(updates.reloading()).toBe(true);
    TestBed.resetTestingModule();
    expect(setup('two').requested).toEqual({ start: 'load', token: 'save-1' });
  });
});
