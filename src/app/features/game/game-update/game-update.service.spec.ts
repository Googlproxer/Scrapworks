import { Dialog } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PublishedVersion } from '@contracts/published-version';
import { RAPIER_VERSION } from '@contracts/physics';
import { SAVE_SCHEMA } from '@contracts/save';
import { Simulation } from '@simulation/ecs-runtime';
import { saveFixture } from '../../../../../tests/support/save-fixture';
import { worldFixture } from '../../../../../tests/support/world-fixture';
import { packWorld } from '../../../../core/saved-world';
import { MemorySaveRepository } from '../../../../persistence/memory-save-repository';
import type { StartRequest } from '../../../shared/updates/start-request';
import { UpdateService } from '../../../shared/updates/update.service';
import { GAMEPLAY_SAVE_REPOSITORY, GameplaySaveService } from '../../save/gameplay-save.service';
import { NotificationCenter, type NotificationOptions } from '../../ui/notifications';
import { UiService } from '../../ui/ui.service';
import { GameRuntimeService } from '../game-runtime.service';
import { GameUpdateService } from './game-update.service';

describe('GameUpdateService', () => {
  let center: NotificationCenter;

  beforeEach(() => (center = new NotificationCenter()));

  afterEach(() => {
    TestBed.resetTestingModule();
    center.destroy();
  });

  function setup({ requested = null as StartRequest | null, playing = true } = {}) {
    const simulation = new Simulation(worldFixture());
    const save = saveFixture(simulation.capture(), 'run', 'stored');
    const published: PublishedVersion = {
      version: 'two',
      saves: {
        schemas: [SAVE_SCHEMA],
        contentVersions: [save.contentVersion],
        physicsVersion: RAPIER_VERSION,
        mapKey: save.mapKey,
      },
    };
    const available = signal<PublishedVersion | null>(null);
    const reloading = signal(false);
    const updates = {
      available,
      reloading,
      requested,
      findNewer: vi.fn(async () => available()),
      reloadAndStart: vi.fn((request: StartRequest) => {
        reloading.set(true);
        return !!request;
      }),
    };
    const view = signal({ ...simulation.view, worldGeneration: 1 });
    const runId = signal<string | null>(playing ? 'run' : null);
    const release = vi.fn();
    const runtime = {
      world: view,
      runId,
      mapKey: signal(save.mapKey),
      errorMessage: signal(null),
      isReady: signal(true),
      currentSceneKey: signal(playing ? 'Game' : 'MainMenu'),
      saveBinding: () =>
        runId() ? { runId: 'run', generation: 1, version: view().tick, pending: false } : null,
      holdForSave: vi.fn(() => release),
      holdForSaveConfirmation: () => () => undefined,
      captureForSave: vi.fn(async () => ({
        boundary: runtime.saveBinding()!,
        packed: Promise.resolve({ world: packWorld(simulation.capture()) }),
      })),
      replaceForSave: vi.fn(async () => undefined),
    };
    const repository = new MemorySaveRepository();
    TestBed.configureTestingModule({
      providers: [
        GameUpdateService,
        GameplaySaveService,
        { provide: UpdateService, useValue: updates },
        { provide: GameRuntimeService, useValue: runtime },
        { provide: GAMEPLAY_SAVE_REPOSITORY, useValue: repository },
        {
          provide: UiService,
          useValue: { openNotification: (options: NotificationOptions) => center.open(options) },
        },
      ],
    });
    return { updates, published, runtime, repository, release, save, view, simulation };
  }

  const notice = () => center.visible().find((entry) => entry.key === 'update');

  async function settle() {
    TestBed.tick();
    await Promise.resolve();
  }

  it('offers an open game the update once, and says nothing without a game', async () => {
    const h = setup();
    const service = TestBed.inject(GameUpdateService);
    await settle();
    expect(service.offer()).toBeNull();
    h.updates.available.set(h.published);
    await settle();
    expect(service.offer()).toBe('reload');
    expect(notice()?.action?.label).toBe('Save and reload');
    expect(notice()?.timeout).toBe(0);
    center.dismiss(notice()!.id);
    h.view.update((view) => ({ ...view, tick: view.tick + 1 }));
    await settle();
    expect(notice()).toBeUndefined();
    // The pause menu keeps offering it.
    expect(service.offer()).toBe('reload');
    h.runtime.runId.set(null);
    expect(service.offer()).toBeNull();
  });

  it('does not offer to reload into a version that cannot continue the game', async () => {
    const h = setup();
    const service = TestBed.inject(GameUpdateService);
    h.updates.available.set({ ...h.published, saves: { ...h.published.saves, mapKey: 'other' } });
    await settle();
    expect(service.offer()).toBe('stay');
    expect(notice()?.message).toContain('cannot continue this run');
    expect(notice()?.action).toBeUndefined();
    await service.saveAndReload();
    expect(h.runtime.captureForSave).not.toHaveBeenCalled();
  });

  it('saves with the game held, then reloads into that save', async () => {
    const h = setup();
    const service = TestBed.inject(GameUpdateService);
    await TestBed.inject(GameplaySaveService).refresh();
    h.updates.available.set(h.published);
    const done = service.saveAndReload();
    expect(service.progress()?.task).toBe('Saving your game…');
    await done;
    const stored = (await h.repository.catalog()).revisions[0];
    expect(stored.kind).toBe('manual');
    expect(h.updates.reloadAndStart).toHaveBeenCalledExactlyOnceWith({
      start: 'load',
      token: stored.token,
    });
    expect(h.release).not.toHaveBeenCalled();
    expect(service.progress()?.task).toBe('Loading the new version…');
    // The browser must not ask about progress that has just been saved.
    h.view.update((view) => ({ ...view, tick: view.tick + 1 }));
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('lets play go on when the save fails', async () => {
    const h = setup();
    const service = TestBed.inject(GameUpdateService);
    await TestBed.inject(GameplaySaveService).refresh();
    h.updates.available.set(h.published);
    vi.spyOn(h.repository, 'save').mockRejectedValue(new Error('Storage is full'));
    await service.saveAndReload();
    expect(h.updates.reloadAndStart).not.toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledOnce();
    expect(service.progress()).toBeNull();
    expect(center.visible().find((entry) => entry.key === 'save-error')?.message).toBe(
      'Storage is full',
    );
  });

  it('opens the chosen game after the reload, behind a loading screen', async () => {
    const h = setup({ requested: { start: 'load', token: 'stored' }, playing: false });
    await h.repository.save(h.save, null);
    const service = TestBed.inject(GameUpdateService);
    expect(service.progress()?.task).toBe('Opening your game…');
    TestBed.tick();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(service.progress()).toBeNull();
    });
    expect(h.runtime.replaceForSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ token: 'stored' }),
      expect.any(Function),
    );
    // The page is new enough already, so it must not go round again.
    expect(h.updates.findNewer).not.toHaveBeenCalled();
  });

  it('starts a game in the newer version, but keeps an open game it could not replace', async () => {
    const h = setup();
    await h.repository.save(h.save, null);
    const saves = TestBed.inject(GameplaySaveService);
    await saves.refresh();
    h.updates.available.set({ ...h.published, saves: { ...h.published.saves, mapKey: 'other' } });
    const dialog = TestBed.inject(Dialog);

    const answer = async (value: boolean) => {
      await vi.waitFor(() => expect(dialog.openDialogs).toHaveLength(1));
      dialog.openDialogs[0].close(value);
    };

    let loading = saves.load('stored');
    await answer(false);
    await loading;
    expect(h.updates.reloadAndStart).not.toHaveBeenCalled();

    h.updates.available.set(h.published);
    loading = saves.load('stored');
    await answer(false);
    await loading;
    expect(h.updates.reloadAndStart).not.toHaveBeenCalled();
    loading = saves.load('stored');
    await answer(true);
    await loading;
    expect(h.updates.reloadAndStart).toHaveBeenCalledExactlyOnceWith({
      start: 'load',
      token: 'stored',
    });
    expect(h.runtime.replaceForSave).not.toHaveBeenCalled();
  });
});
