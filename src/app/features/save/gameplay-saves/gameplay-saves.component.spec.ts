import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { Simulation } from '@simulation/ecs-runtime';
import { MemorySaveRepository } from '../../../../persistence/memory-save-repository';
import { worldFixture } from '../../../../../tests/support/world-fixture';
import { saveFixture } from '../../../../../tests/support/save-fixture';
import { packWorld } from '../../../../core/saved-world';
import { objectSaveFixture } from '../../../../../tests/support/object-save-fixture';
import { createBackup } from '../../../../persistence/save-backup';
import { GameRuntimeService } from '../../game/game-runtime.service';
import { GAMEPLAY_SAVE_REPOSITORY, GameplaySaveService } from '../gameplay-save.service';
import { GameplaySavesComponent } from './gameplay-saves.component';
import { NotificationCenter, type NotificationOptions } from '../../ui/notifications';
import { UiService } from '../../ui/ui.service';
import { waitForSignal } from '../../../../testing/wait-for-state';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

describe('Gameplay run history and backup controls', () => {
  async function setup(notifications = new NotificationCenter()) {
    const simulation = new Simulation(worldFixture());
    const view = signal(simulation.view),
      runId = signal<string | null>('active-run');
    const repository = new MemorySaveRepository();
    const mapKey = signal<string | undefined>(undefined);
    const runtime = {
      world: view,
      runId,
      mapKey,
      saveBinding: () => {
        const run = runId();
        return run ? { runId: run, generation: 1, version: view().tick, pending: false } : null;
      },
      holdForSave: () => () => undefined,
      holdForSaveConfirmation: () => () => undefined,
      captureForSave: async () => ({
        boundary: runtime.saveBinding()!,
        packed: Promise.resolve({ world: packWorld(simulation.capture()) }),
      }),
      validateForSave: vi.fn(async (): Promise<void> => undefined),
      replaceForSave: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      imports: [GameplaySavesComponent],
      providers: [
        GameplaySaveService,
        { provide: GameRuntimeService, useValue: runtime },
        { provide: GAMEPLAY_SAVE_REPOSITORY, useValue: repository },
        {
          provide: UiService,
          useValue: {
            openNotification: (options: NotificationOptions) => notifications.open(options),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(GameplaySavesComponent);
    const saves = TestBed.inject(GameplaySaveService);
    await fixture.whenStable();
    await saves.refresh();
    await fixture.whenStable();
    return { fixture, saves, repository, runtime, view, simulation, runId, mapKey };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('warns before unload until a visibility checkpoint commits, then stops warning', async () => {
    const h = await setup();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    try {
      expect(canUnload()).toBe(false);
      document.dispatchEvent(new Event('visibilitychange'));
      await h.saves.refresh();
      expect(await h.repository.load()).toBeUndefined();

      let finish!: () => void;
      let entered!: () => void;
      const blocked = new Promise<void>((resolve) => (finish = resolve));
      const saving = new Promise<void>((resolve) => (entered = resolve));
      const write = h.repository.save.bind(h.repository);
      vi.spyOn(h.repository, 'save').mockImplementationOnce(async (...args) => {
        entered();
        await blocked;
        await write(...args);
      });
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      await saving;
      try {
        expect(canUnload()).toBe(false);
      } finally {
        finish();
        await h.saves.refresh();
      }
      expect((await h.repository.load())?.kind).toBe('auto');
      expect(canUnload()).toBe(true);

      h.view.set({ ...h.view(), tick: h.view().tick + 1 });
      expect(canUnload()).toBe(false);
      h.runId.set(null);
      await h.fixture.whenStable();
      expect(canUnload()).toBe(true);
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('tells a player who tries to leave during a save to wait, and when the save is done', async () => {
    const notifications = new NotificationCenter();
    const notice = vi.spyOn(notifications, 'open');
    const h = await setup(notifications);

    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    const shown = () => notifications.visible().map(({ title, message }) => title ?? message);

    /** Try to leave while the next save is being packed, then let it finish or fail. */
    const leaveDuring = async (outcome: 'saved' | 'failed', change?: () => void) => {
      const capture = h.runtime.captureForSave;
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => (finish = resolve));
      h.runtime.captureForSave = async () => {
        const { boundary, packed } = await capture();
        return {
          boundary,
          packed: gate.then(() => {
            if (outcome === 'failed') throw new Error('Injected packing failure');
            return packed;
          }),
        };
      };
      const saving = h.saves.save();
      await h.fixture.whenStable();
      change?.();
      expect(canUnload()).toBe(false);
      expect(shown()).toContain('Still saving');
      finish();
      await saving;
      h.runtime.captureForSave = capture;
      await h.fixture.whenStable();
      expect(shown()).not.toContain('Still saving');
    };

    try {
      await leaveDuring('saved');
      expect(notice.mock.lastCall?.[0]).toMatchObject({
        title: 'Save finished',
        message: 'You can close this page now.',
      });
      expect(canUnload()).toBe(true);

      await leaveDuring('saved', () => h.view.set({ ...h.view(), tick: h.view().tick + 1 }));
      expect(notice.mock.lastCall?.[0].message).toContain('Play since the save started');

      await leaveDuring('failed');
      expect(shown()).toContain('Save problem');

      await h.saves.save();
      expect(notice.mock.lastCall?.[0].message).toBe('Game saved.');
    } finally {
      notifications.destroy();
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('names runs, inspects independent history and imports without activating, with accessible stable controls', async () => {
    const h = await setup();
    try {
      h.saves.runName.set({ name: 'Lake works' });
      await h.saves.save();
      const original = (await h.repository.load())!;
      h.saves.importName.set({ name: 'Backup copy' });
      await h.saves.inspectFile(
        new File([(await createBackup(original)).data], 'backup.scrapworks'),
      );
      await h.saves.import();
      await h.fixture.whenStable();
      expect(h.saves.runs()).toHaveLength(2);
      expect(h.runtime.replaceForSave).not.toHaveBeenCalled();
      const element = h.fixture.nativeElement as HTMLElement;
      const select = element.querySelector<HTMLSelectElement>('[data-save-run]')!;
      select.value = original.runId;
      select.dispatchEvent(new Event('change'));
      await h.fixture.whenStable();
      expect(h.saves.status().slot?.token).toBe(original.token);
      const check = [...element.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Check saves again',
      )!;
      const before = check.getBoundingClientRect().top;
      await h.saves.inspectFile(new File(['{'], 'invalid.json'));
      await h.fixture.whenStable();
      expect(h.saves.status().phase).toBe('error');
      expect(check.getBoundingClientRect().top).toBe(before);
      expect((await axe.run(element)).violations).toEqual([]);
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('rejects an oversized file before reading it and reports failed capability APIs without blocking backup', async () => {
    const h = await setup();
    try {
      const file = new File(['{}'], 'large.json');
      Object.defineProperty(file, 'size', { value: 97 * 1024 * 1024 });
      const read = vi.spyOn(file, 'arrayBuffer');
      await h.saves.inspectFile(file);
      expect(read).not.toHaveBeenCalled();
      expect(h.saves.status().message).toContain('too large');
      vi.spyOn(navigator.storage, 'estimate').mockRejectedValueOnce(new Error('Denied'));
      await h.saves.checkStorage();
      expect(h.saves.storageMessage()).toContain('check failed');
      expect(h.saves.busy()).toBe(false);
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('shows unreadable revisions alongside usable history and requires confirmation before cleanup', async () => {
    const h = await setup();
    let damaged = true;
    try {
      await h.saves.save();
      const healthy = await h.repository.load();
      vi.spyOn(h.repository, 'catalog').mockImplementation(async () => ({
        revisions: await h.repository.list(),
        issues: damaged
          ? [{ id: 'broken', label: 'Revision broken', message: 'Unsupported save format.' }]
          : [],
      }));
      const remove = vi.spyOn(h.repository, 'deleteDamaged').mockImplementation(async () => {
        damaged = false;
      });
      await h.saves.refresh();
      await h.fixture.whenStable();
      const root = h.fixture.nativeElement as HTMLElement;
      expect(root.textContent).toContain('Unreadable saved revisions');
      expect(root.textContent).toContain('Unsupported save format.');
      expect(h.saves.history()).toHaveLength(1);
      expect((await axe.run(root)).violations).toEqual([]);
      const dialog = TestBed.inject(Dialog);
      let opened = firstValueFrom(dialog.afterOpened);
      let request = h.saves.deleteDamaged('broken');
      (await opened).close(false);
      await request;
      expect(remove).not.toHaveBeenCalled();
      opened = firstValueFrom(dialog.afterOpened);
      request = h.saves.deleteDamaged('broken');
      (await opened).close(true);
      await request;
      await h.fixture.whenStable();
      expect(remove).toHaveBeenCalledExactlyOnceWith('broken');
      expect(h.saves.status().issues).toEqual([]);
      expect(await h.repository.load()).toEqual(healthy);
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it.each([
    {
      description: 'restores file chooser focus after validation re-enables the save controls',
      moveFocus: false,
    },
    {
      description: 'preserves focus moved to another control during backup validation',
      moveFocus: true,
    },
  ])('$description', async ({ moveFocus }) => {
    const h = await setup();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    h.runtime.validateForSave.mockImplementationOnce(() => gate);
    try {
      const element = h.fixture.nativeElement as HTMLElement;
      const input = element.querySelector<HTMLInputElement>('[data-save-import]')!;
      input.focus();
      const inspecting = h.saves.inspectFile(
        new File([JSON.stringify(objectSaveFixture(h.simulation.capture()))], 'backup.json'),
      );
      await waitForSignal(
        h.saves.status,
        (s) => s.phase === 'importing',
        h.fixture.componentRef.injector,
      );
      await h.fixture.whenStable();
      expect(input.matches(':disabled')).toBe(true);
      // Chromium moves focus off a disabled control when it next draws a frame.
      await vi.waitFor(() => expect(document.activeElement).toBe(document.body));
      const expectedFocus = moveFocus ? element.querySelector<HTMLElement>('.status')! : input;
      if (moveFocus) expectedFocus.focus();
      finish();
      await inspecting;
      await h.fixture.whenStable();
      expect(h.saves.status().inspected).not.toBeNull();
      expect(input.matches(':disabled')).toBe(false);
      expect(document.activeElement).toBe(expectedFocus);
    } finally {
      finish();
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('autosaves completed active ticks without disabling or moving a focused field', async () => {
    const h = await setup();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const write = h.repository.save.bind(h.repository);
    vi.spyOn(h.repository, 'save').mockImplementationOnce(async (...args) => {
      await gate;
      return write(...args);
    });
    try {
      const input = (h.fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '[data-save-run-name]',
      )!;
      input.focus();
      const top = input.getBoundingClientRect().top;
      // A paused or hidden world publishes the same completed tick and contributes zero time.
      h.view.set({ ...h.view() });
      await h.fixture.whenStable();
      expect(await h.repository.list()).toEqual([]);
      h.view.set({ ...h.view(), tick: 2400 });
      await h.fixture.whenStable();
      await waitForSignal(
        h.saves.status,
        (s) => s.phase === 'saving',
        h.fixture.componentRef.injector,
      );
      expect(document.activeElement).toBe(input);
      expect(input.matches(':disabled')).toBe(false);
      expect(input.getBoundingClientRect().top).toBe(top);
      finish();
      await waitForSignal(
        h.saves.status,
        (s) => s.message === 'Autosave committed.',
        h.fixture.componentRef.injector,
      );
      expect((await h.repository.load())?.kind).toBe('auto');
      expect((await h.repository.list()).some((m) => m.kind === 'manual')).toBe(false);
    } finally {
      finish();
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('a late file read cannot replace a newer inspection', async () => {
    const h = await setup();
    try {
      const valid = objectSaveFixture(h.simulation.capture());
      let finish!: (data: ArrayBuffer) => void;
      const file = new File([], 'slow.json');
      const reading = new Promise<void>((entered) =>
        vi.spyOn(file, 'arrayBuffer').mockImplementation(() => {
          entered();
          return new Promise((resolve) => {
            finish = resolve;
          });
        }),
      );
      const slow = h.saves.inspectFile(file);
      await reading;
      await h.saves.inspectFile(new File(['{'], 'newer-invalid.json'));
      finish(await new Blob([JSON.stringify(valid)]).arrayBuffer());
      await slow;
      expect(h.saves.status().inspected).toBeNull();
      expect(h.saves.status().message).toContain('not a Scrapworks save');
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });

  it('labels each revision with whether this version can play it, without moving the controls', async () => {
    const h = await setup();
    try {
      const root = h.fixture.nativeElement as HTMLElement;
      const current = saveFixture(h.simulation.capture(), 'current-run', 'current-token');
      await h.repository.save(current, null);
      // This build ships a different map from the one the save was made on.
      h.mapKey.set('shipped-map');
      await h.saves.refresh();
      await h.fixture.whenStable();

      const load = [...root.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Load selected revision',
      )!;

      const badge = () => root.querySelector('[data-save-compatibility]')!;

      const detail = () => root.querySelector('[data-save-compatibility-detail]')!;

      const top = load.getBoundingClientRect().top;
      expect(badge().getAttribute('data-save-compatibility')).toBe('new-game');
      expect(badge().textContent).toContain('Needs a New Game');
      expect(detail().textContent).toContain('The world map has changed');
      expect(load.disabled).toBe(true);
      expect(root.querySelector('[data-save-run]')!.textContent).toContain('can’t load');
      expect(root.querySelector('[data-save-revision]')!.textContent).toContain('can’t load');

      h.mapKey.set(current.mapKey);
      await h.fixture.whenStable();
      expect(badge().getAttribute('data-save-compatibility')).toBe('ready');
      expect(badge().textContent).toContain('Works with this version');
      expect(root.querySelector('[data-save-run]')!.textContent).not.toContain('can’t load');
      expect(load.disabled).toBe(false);
      expect(load.getBoundingClientRect().top).toBe(top);
      const results = await axe.run(root);
      expect(results.violations).toEqual([]);
    } finally {
      h.fixture.destroy();
      h.simulation.dispose();
    }
  });
});
