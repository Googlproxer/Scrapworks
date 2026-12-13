import { DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LEGACY_OPENING } from '@content/opening';
import type { CommandSubmission } from '@contracts/session-event';
import {
  isTestingCheckpointId,
  TESTING_CHECKPOINT_IDS,
  type TestingCheckpointId,
} from '@contracts/testing-checkpoint';
import { GameRuntimeService } from '../game-runtime.service';

@Component({
  host: { class: 'sw-shell sw-dialog' },
  selector: 'app-dev-tools',
  templateUrl: './dev-tools.component.html',
  styleUrl: './dev-tools.component.scss',
})
export class DevToolsComponent {
  private readonly ref = inject(DialogRef);
  private readonly runtime = inject(GameRuntimeService);
  protected readonly choices = TESTING_CHECKPOINT_IDS;
  protected readonly labels: Record<TestingCheckpointId, string> = {
    'first-factory': 'First Factory',
    'sorting-labs': 'Sorting & Labs',
    restoration: 'Restoration',
  };
  protected readonly selected = signal<TestingCheckpointId>('first-factory');
  protected readonly pending = signal<Extract<CommandSubmission, { status: 'queued' }> | null>(
    null,
  );
  protected readonly status = signal('');
  protected readonly description = computed(() => {
    const legacy = this.runtime.world()?.opening?.contentVersion === LEGACY_OPENING.content.version;
    switch (this.selected()) {
      case 'first-factory':
        return legacy
          ? 'Opening research, Mini Fabrication, power, extraction, mixed recycling, and basic fabrication.'
          : 'Opening research, Mini Fabrication, power, extraction, recycling, basic fabrication, conveyors, and storage.';
      case 'sorting-labs':
        return legacy
          ? 'First Factory plus medium fabrication, labs, research kits, conveyors, storage, and sorting.'
          : 'First Factory plus medium fabrication, labs, research kits, and sorting.';
      case 'restoration':
        return 'Sorting & Labs plus energy storage, water treatment, greenhouse restoration, coal power, and pollution mitigation.';
    }
  });

  public constructor() {
    this.runtime.events$.pipe(takeUntilDestroyed()).subscribe(({ event, generation }) => {
      const pending = this.pending();
      if (
        !pending ||
        generation !== pending.generation ||
        event.kind !== 'command-result' ||
        event.acknowledgement.sequence !== pending.sequence
      )
        return;

      this.pending.set(null);
      const { result } = event.acknowledgement;
      if (result === 'cancelled') this.status.set('Checkpoint cancelled.');
      else if (result.accepted) {
        this.status.set(
          `${this.labels[this.selected()]} applied. Your bag now contains the checkpoint materials.`,
        );
      } else if (result.reason === 'capacity') {
        this.status.set('Checkpoint materials could not fit in your bag.');
      } else {
        this.status.set('Testing checkpoints are unavailable in this session.');
      }
    });
  }

  protected select(value: string): void {
    if (this.pending() || !isTestingCheckpointId(value)) return;
    this.selected.set(value);
    this.status.set('');
  }

  protected apply(): void {
    if (this.pending()) return;
    const request = this.runtime.command({
      type: 'apply-testing-checkpoint',
      checkpoint: this.selected(),
    });
    if (request.status === 'unavailable') {
      this.status.set('The game is busy. Try again when it is ready.');
      return;
    }
    this.pending.set(request);
    this.status.set('Applying checkpoint…');
  }

  protected close(): void {
    this.ref.close();
  }
}
