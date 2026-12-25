import {
  afterNextRender,
  computed,
  DOCUMENT,
  effect,
  DestroyRef,
  inject,
  InjectionToken,
  Injector,
  Service,
  signal,
  untracked,
} from '@angular/core';
import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom, fromEvent, Subscription, timer, finalize } from 'rxjs';
import type { PublishedVersion } from '@contracts/published-version';
import type { SaveMetadata, SaveRepository } from '@contracts/save';
import { canContinueIn } from '../../../persistence/published-version';
import {
  saveCompatibility,
  SaveIncompatibleError,
  type SaveCompatibility,
} from '../../../persistence/save-compatibility';
import {
  discardQuestion,
  SaveCoordinator,
  type SaveOutcome,
  type SaveStatus,
} from '../../../persistence/save-coordinator';
import { SaveConflictError } from '../../../persistence/revision-policy';
import { GameRuntimeService } from '../game/game-runtime.service';
import { SaveConfirmationComponent } from './save-confirmation/save-confirmation.component';
import { MAX_BACKUP_BYTES } from '../../../persistence/save-backup';
import { UiDialogRegistry } from '../ui/ui-dialog-registry';
import type { NotificationRef } from '../ui/notifications';
import { UiService } from '../ui/ui.service';
import { AnalyticsService } from '../../shared/analytics/analytics.service';
import type { StartRequest } from '../../shared/updates/start-request';
import { UpdateService } from '../../shared/updates/update.service';
import { LEGACY_OPENING, openingCatalogue } from '@content/opening';

export const GAMEPLAY_SAVE_REPOSITORY = new InjectionToken<SaveRepository>(
  'Gameplay save repository',
);

@Service({ autoProvided: false })
export class GameplaySaveService {
  private readonly analytics = inject(AnalyticsService);
  private readonly updates = inject(UpdateService);
  private readonly runtime = inject(GameRuntimeService);
  private readonly ui = inject(UiService, { optional: true });
  private readonly dialog = inject(Dialog);
  private readonly dialogRegistry = inject(UiDialogRegistry);
  private readonly injector = inject(Injector);
  private confirmation?: DialogRef<boolean, SaveConfirmationComponent>;
  private cancelStage?: () => void;
  private fileReadSerial = 0;
  /** The player tried to leave during a save, and is told when it is done. */
  private leaving = false;
  private openingSince = 0;
  private waitNotice?: NotificationRef;
  private readonly coordinator = new SaveCoordinator(
    inject(GAMEPLAY_SAVE_REPOSITORY),
    {
      binding: () => this.runtime.saveBinding(),
      hold: () => this.runtime.holdForSave(),
      capture: () => this.runtime.captureForSave(),
      validate: (save) => this.runtime.validateForSave(save),
      replace: (save) => this.runtime.replaceForSave(save, () => this.stageUi()),
      mapKey: () => this.runtime.mapKey(),
    },
    (message) => this.confirm(message),
    () => crypto.randomUUID(),
    () => new Date().toISOString(),
  );
  private readonly statusValue = signal(this.coordinator.status);
  private readonly pending = signal(0);
  private readonly lifetime = new Subscription();
  public readonly runName = signal({ name: 'Untitled run' });
  public readonly importName = signal({ name: 'Imported run' });
  public readonly storageMessage = signal('Storage capacity has not been checked.');
  public readonly runs = computed(() => {
    const seen = new Set<string>();
    return this.status().revisions.filter((m) => {
      if (seen.has(m.runId)) return false;
      seen.add(m.runId);
      return true;
    });
  });
  public readonly history = computed(() =>
    this.status().revisions.filter((m) => m.runId === this.status().slot?.runId),
  );
  public readonly status = this.statusValue.asReadonly();
  private readonly saving = computed(() => this.status().phase === 'saving');
  public readonly loadAdjustment = computed(() => {
    const removed = this.status().removedResearch;
    if (!removed.length) return '';
    const names = removed.map(
      (id) =>
        (
          openingCatalogue(this.runtime.world()?.opening?.contentVersion) ?? LEGACY_OPENING
        ).technologies.find((technology) => technology.id === id)?.name ?? id,
    );
    return `Removed queued research with unmet prerequisites: ${names.join(', ')}. All research investment and progress remain. Save to keep the adjusted queue.`;
  });
  public readonly busy = computed(
    () =>
      this.pending() > 0 ||
      (!['idle', 'error'].includes(this.status().phase) && this.status().message !== 'Autosaving…'),
  );
  /** Compatibility of the selected revision, which Continue and Load both act on. */
  public readonly selectedCompatibility = computed(() => {
    const slot = this.status().slot;
    return slot ? this.compatibility(slot) : null;
  });
  public readonly hasSession = computed(() => !!this.runtime.runId());
  public readonly runId = this.runtime.runId;
  public readonly unsaved = computed(() => {
    this.status();
    this.runtime.world();
    return this.coordinator.dirty;
  });
  public readonly savedTime = computed(() => {
    const slot = this.status().slot;
    return slot ? new Date(slot.savedAt).toLocaleString() : '';
  });

  public constructor() {
    const subscription = this.coordinator.changes$.subscribe((status) => {
      this.statusValue.set(status);
      const told = this.reportWhileLeaving(status.phase);
      // The in-game HUD no longer shows save status text, so failures surface as notices.
      if (status.phase === 'error')
        this.ui?.openNotification({
          key: 'save-error',
          title: 'Save problem',
          message: status.message,
          tone: 'error',
        });
      else if (status.message === 'Game saved.' && !told)
        this.ui?.openNotification({ key: 'save-result', message: 'Game saved.', tone: 'success' });
      if (status.removedResearch.length)
        this.ui?.openNotification({
          key: 'research-queue-adjusted',
          title: 'Research queue updated',
          message: this.loadAdjustment(),
          tone: 'warning',
        });
      if (status.message === 'Game loaded.' || status.message === 'New game started.')
        this.runName.set({ name: this.coordinator.name });
    });
    this.lifetime.add(this.coordinator.outcomes$.subscribe((outcome) => this.report(outcome)));
    let observed: { run: string; tick: number } | undefined;
    effect(() => {
      const world = this.runtime.world(),
        binding = this.runtime.saveBinding();
      const name = this.runName().name;
      untracked(() => {
        this.coordinator.name = name;
        if (!world || !binding) {
          observed = undefined;
          return;
        }
        const run = `${binding.runId}/${binding.generation}`;
        const seconds =
          observed?.run === run ? Math.max(0, world.tick - observed.tick) * world.stepSeconds : 0;
        observed = { run, tick: world.tick };
        this.coordinator.advanceActive(seconds);
      });
    });
    const ownerDocument = inject(DOCUMENT);
    this.lifetime.add(
      fromEvent(ownerDocument, 'visibilitychange').subscribe(() => {
        if (!ownerDocument.hidden) return;
        this.coordinator.name = this.runName().name;
        void this.coordinator.autosaveOnHide();
      }),
    );
    const ownerWindow = ownerDocument.defaultView;
    if (ownerWindow)
      effect((onCleanup) => {
        // A save outlives the session it copied.
        if (!this.saving() && !this.hasSession()) return;
        const warning = fromEvent<BeforeUnloadEvent>(ownerWindow, 'beforeunload').subscribe(
          (event) => {
            if (this.updates.reloading()) return;
            const saving = this.coordinator.status.phase === 'saving';
            // Commands can be pending before the next published view reaches Angular.
            if (!saving && !this.coordinator.dirty) return;
            event.preventDefault();
            event.returnValue = true;
            // Seen when the player chooses to stay in the browser's own prompt.
            if (saving) this.askToWait();
          },
        );
        onCleanup(() => warning.unsubscribe());
      });
    void this.coordinator.refresh();
    inject(DestroyRef).onDestroy(() => {
      this.fileReadSerial++;
      this.confirmation?.close(false);
      this.cancelStage?.();
      subscription.unsubscribe();
      this.lifetime.unsubscribe();
      this.coordinator.dispose();
    });
  }

  private report(outcome: SaveOutcome): void {
    if (outcome.kind === 'opening') {
      this.openingSince = performance.now();
      this.analytics.capture('game_started', { start: outcome.start }, { outsideGame: true });
      return;
    }
    if (outcome.kind === 'started') {
      this.analytics.capture('world_ready', {
        start: outcome.start,
        load_seconds: Math.round((performance.now() - this.openingSince) / 100) / 10,
      });
      return;
    }
    const { phase, error } = outcome;
    // Failures in other phases are refused requests, such as saving with no game open.
    if (phase !== 'saving' && phase !== 'loading' && phase !== 'new-game') return;
    const reason =
      error instanceof SaveConflictError
        ? 'conflict'
        : error instanceof SaveIncompatibleError
          ? 'incompatible'
          : error instanceof Error
            ? error.name
            : 'unknown';
    this.analytics.capture('save_failed', { operation: phase, reason });
    if (reason !== 'conflict') this.analytics.captureError(error);
  }

  private askToWait(): void {
    this.leaving = true;
    this.waitNotice = this.ui?.openNotification({
      key: 'save-result',
      title: 'Still saving',
      message: 'Keep this page open. You will be told when the save is finished.',
      tone: 'warning',
      timeout: 0,
    });
  }

  /** Replaces the notice of `askToWait`, or removes it when a failure has its own. */
  private reportWhileLeaving(phase: SaveStatus['phase']): boolean {
    if (!this.leaving || phase === 'saving') return false;
    this.leaving = false;
    if (phase === 'error') this.waitNotice?.dismiss();
    else
      this.ui?.openNotification({
        key: 'save-result',
        title: 'Save finished',
        message: this.coordinator.dirty
          ? 'You can close this page now. Play since the save started is not in it.'
          : 'You can close this page now.',
        tone: 'success',
        timeout: 0,
      });
    return true;
  }

  private operation(work: () => Promise<void>): Promise<void> {
    const focus = document.activeElement;
    this.pending.update((value) => value + 1);
    return work().finally(() => {
      this.pending.update((value) => value - 1);
      if (
        !this.pending() &&
        !this.lifetime.closed &&
        focus instanceof HTMLElement &&
        focus.isConnected
      )
        afterNextRender(
          () => {
            if (
              !this.busy() &&
              document.activeElement === document.body &&
              focus.isConnected &&
              !focus.matches(':disabled')
            )
              focus.focus();
          },
          { injector: this.injector },
        );
    });
  }

  /** Metadata verdict plus anything this session learned by trying to load the revision. */
  public compatibility(save: SaveMetadata): SaveCompatibility {
    return saveCompatibility(save, {
      mapKey: this.runtime.mapKey(),
      loadFailure: this.status().loadFailures[save.token],
    });
  }

  public save(): Promise<void> {
    this.coordinator.name = this.runName().name;
    return this.operation(async () => {
      await this.coordinator.save();
    });
  }

  /**
   * Saves with the game held, then leaves it held for `leave` to replace the page. Play goes on if
   * the save fails or `leave` returns false.
   */
  public saveThen(leave: (token: string) => boolean): Promise<void> {
    this.coordinator.name = this.runName().name;
    return this.operation(async () => {
      const release = this.runtime.holdForSave();
      let left = false;
      try {
        const token = await this.coordinator.save();
        left = token !== null && leave(token);
      } finally {
        if (!left) release();
      }
    });
  }

  public load(token = this.status().slot?.token): Promise<void> {
    return this.start({ start: 'load', token });
  }

  /** Loads the newest save from the main menu's Continue button. */
  public continue(): Promise<void> {
    return this.start({ start: 'continue', token: this.status().slot?.token });
  }

  public newGame(): Promise<void> {
    return this.start({ start: 'new' });
  }

  /** Opens a game in the version that is running, without looking for a newer one. */
  public open(request: StartRequest): Promise<void> {
    return this.operation(() =>
      request.start === 'new'
        ? this.coordinator.newGame()
        : this.coordinator.load(request.token, request.start),
    );
  }

  private start(request: StartRequest): Promise<void> {
    return this.operation(async () => {
      // Opening a game downloads files that a newer version has replaced, so open it there.
      const published = await this.updates.findNewer();
      if (published && this.canLeaveFor(published, request)) {
        if (this.coordinator.dirty && !(await this.confirm(discardQuestion(request.start)))) return;
        if (this.updates.reloadAndStart(request)) return;
      }
      await this.open(request);
    });
  }

  /** An open game is not given up for a save that the newer version cannot load. */
  private canLeaveFor(published: PublishedVersion, request: StartRequest): boolean {
    if (!this.hasSession() || request.start === 'new') return true;
    const save = this.status().revisions.find((revision) => revision.token === request.token);
    return !!save && canContinueIn(published, save);
  }

  public delete(scope: 'run' | 'revision' = 'run'): Promise<void> {
    return this.operation(() => this.coordinator.delete(scope));
  }

  public refresh(): Promise<void> {
    return this.coordinator.refresh();
  }

  public select(token: string): void {
    this.coordinator.select(token);
  }

  public deleteLegacy(): Promise<void> {
    return this.operation(() => this.coordinator.deleteLegacy());
  }

  public deleteDamaged(id: string): Promise<void> {
    return this.operation(() => this.coordinator.deleteDamaged(id));
  }

  public import(): Promise<void> {
    return this.operation(() => this.coordinator.import(this.importName().name));
  }

  public inspectFile(file: File): Promise<void> {
    const serial = ++this.fileReadSerial;
    return this.operation(async () => {
      if (file.size > MAX_BACKUP_BYTES) {
        this.coordinator.rejectImport('The backup file is too large. Maximum file size is 96 MiB.');
        return;
      }
      try {
        // Hold the contents now, so a file that changes or disappears is reported straight away.
        const contents = new Blob([await file.arrayBuffer()]);
        if (serial === this.fileReadSerial) await this.coordinator.inspect(contents);
      } catch {
        if (serial === this.fileReadSerial)
          this.coordinator.rejectImport(
            'The backup file could not be read. Choose it again or try another file.',
          );
      }
    });
  }

  public download(token?: string): Promise<void> {
    return this.operation(async () => {
      const backup = await this.coordinator.backup(token);
      if (!backup) return;
      const url = URL.createObjectURL(backup.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = backup.filename;
      link.click();
      this.lifetime.add(
        timer(1000)
          .pipe(finalize(() => URL.revokeObjectURL(url)))
          .subscribe(),
      );
    });
  }

  public async checkStorage(requestPersistence = false): Promise<void> {
    try {
      const storage = navigator.storage;
      if (!storage) {
        this.storageMessage.set(
          'Storage estimates and persistence are unavailable. Backups remain available.',
        );
        return;
      }
      const granted =
        requestPersistence && storage.persist
          ? await storage.persist()
          : storage.persisted
            ? await storage.persisted()
            : false;
      const estimate = storage.estimate ? await storage.estimate() : {};
      const usage =
        estimate.usage === undefined
          ? 'Usage unavailable'
          : `${(estimate.usage / 1048576).toFixed(1)} MiB used`;
      const capacity =
        estimate.quota === undefined
          ? ''
          : ` of about ${(estimate.quota / 1048576).toFixed(0)} MiB`;
      this.storageMessage.set(
        `${usage}${capacity}. ${granted ? 'Persistent storage granted.' : 'Persistence is not granted.'} Estimates are advisory; keep backups.`,
      );
    } catch {
      this.storageMessage.set(
        'Storage capability check failed. Try saving or downloading a backup.',
      );
    }
  }

  private async confirm(message: string): Promise<boolean> {
    const release = this.runtime.holdForSaveConfirmation();
    let unregister: (() => void) | undefined;
    let ref: DialogRef<boolean, SaveConfirmationComponent> | undefined;
    try {
      ref = this.dialog.open<boolean, string, SaveConfirmationComponent>(
        SaveConfirmationComponent,
        {
          data: message,
          role: 'alertdialog',
          ariaLabelledBy: 'save-confirm-title',
          restoreFocus: true,
        },
      );
      this.confirmation = ref;
      unregister = this.dialogRegistry.register(ref);
      return !!(await firstValueFrom(ref.closed));
    } finally {
      if (this.confirmation === ref) this.confirmation = undefined;
      unregister?.();
      release();
    }
  }

  private stageUi(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const render = afterNextRender(
        () => {
          this.cancelStage = undefined;
          if (
            this.runtime.world()?.opening?.state.handcraft &&
            !document.querySelector('#field-kit app-handcraft-panel')
          )
            reject(new Error('The saved crafting panel could not be prepared.'));
          else resolve();
        },
        { injector: this.injector },
      );
      this.cancelStage = () => {
        render.destroy();
        reject(new Error('The game page closed while loading.'));
      };
    });
  }
}
