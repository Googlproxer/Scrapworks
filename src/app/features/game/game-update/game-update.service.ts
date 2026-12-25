import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import type { LoadingStatus } from '@contracts/loading';
import { RAPIER_VERSION } from '@contracts/physics';
import { SAVE_SCHEMA } from '@contracts/save';
import { canContinueIn } from '../../../../persistence/published-version';
import { UpdateService } from '../../../shared/updates/update.service';
import { GameplaySaveService } from '../../save/gameplay-save.service';
import { UiService } from '../../ui/ui.service';
import { GameRuntimeService } from '../game-runtime.service';

/** Offers an open game the move to a newer version, and opens the chosen game after a reload. */
@Service({ autoProvided: false })
export class GameUpdateService {
  private readonly updates = inject(UpdateService);
  private readonly runtime = inject(GameRuntimeService);
  private readonly saves = inject(GameplaySaveService);
  private readonly ui = inject(UiService);
  private readonly dialog = inject(Dialog);
  private readonly task = signal(this.updates.requested ? 'Opening your game…' : null);

  /** Covers the page while a game is saved, reloaded or opened again. */
  public readonly progress = computed<LoadingStatus | null>(() => {
    const task = this.updates.reloading() ? 'Loading the new version…' : this.task();
    return task === null ? null : { task, progress: null };
  });

  /** `reload` can carry the open game over. `stay` means the newer version cannot continue it. */
  public readonly offer = computed<'reload' | 'stay' | null>(() => {
    const published = this.updates.available();
    if (!published || !this.saves.hasSession() || this.runtime.errorMessage()) return null;
    const contentVersion = this.runtime.world()?.opening?.contentVersion;
    const mapKey = this.runtime.mapKey();
    return contentVersion !== undefined &&
      mapKey !== undefined &&
      canContinueIn(published, {
        schema: SAVE_SCHEMA,
        contentVersion,
        physicsVersion: RAPIER_VERSION,
        mapKey,
      })
      ? 'reload'
      : 'stay';
  });

  public constructor() {
    // Opening another game clears its notices, so each open game is told once.
    const game = computed(() => this.runtime.world()?.worldGeneration);
    let told: string | undefined;
    effect(() => {
      const offer = this.offer();
      if (!offer || this.progress()) return;
      const key = `${this.updates.available()?.version}/${game()}/${offer}`;
      if (told === key) return;
      told = key;
      // After the effect that clears the previous game's notices, whichever runs first.
      queueMicrotask(() => this.tell(offer));
    });

    let request = this.updates.requested;
    effect(() => {
      if (
        !request ||
        !this.runtime.isReady() ||
        this.runtime.currentSceneKey() !== 'MainMenu' ||
        this.saves.status().phase === 'checking'
      )
        return;
      const chosen = request;
      request = null;
      untracked(() => void this.saves.open(chosen).finally(() => this.task.set(null)));
    });
  }

  /** Saves the open game and comes back to it in the new version. Play goes on if saving fails. */
  public async saveAndReload(): Promise<void> {
    if (this.offer() !== 'reload' || this.progress()) return;
    this.dialog.closeAll();
    this.task.set('Saving your game…');
    try {
      await this.saves.saveThen((token) => this.updates.reloadAndStart({ start: 'load', token }));
    } finally {
      this.task.set(null);
    }
  }

  private tell(offer: 'reload' | 'stay'): void {
    this.ui.openNotification(
      offer === 'reload'
        ? {
            key: 'update',
            title: 'New version ready',
            message: 'Reload when it suits you. You will come straight back to this game.',
            timeout: 0,
            action: { label: 'Save and reload', run: () => void this.saveAndReload() },
          }
        : {
            key: 'update',
            title: 'New version ready',
            message:
              'It cannot continue this run, so keep playing here for as long as you like. Reload to start a New Game in it.',
            timeout: 0,
          },
    );
  }
}
