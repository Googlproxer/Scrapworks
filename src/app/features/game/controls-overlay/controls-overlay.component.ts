import { Component, computed, inject } from '@angular/core';
import { defaultProfile } from '@contracts/input';
import { BindingLabels } from '../../controls/binding-labels.service';
import { GameRuntimeService } from '../game-runtime.service';

type GameplayAction = keyof typeof defaultProfile.contexts.gameplay;

/** Gameplay controls in reading order; each row names the action and its current bindings. */
const ROWS: readonly { readonly label: string; readonly actions: readonly GameplayAction[] }[] = [
  { label: 'Move', actions: ['move'] },
  { label: 'Sprint', actions: ['sprint'] },
  { label: 'Orbit camera', actions: ['orbit'] },
  { label: 'Zoom', actions: ['zoomIn', 'zoomOut'] },
  { label: 'Salvage (hold)', actions: ['salvage'] },
  { label: 'Toggle salvage', actions: ['toggleSalvage'] },
  { label: 'Inspect or pick up', actions: ['interact'] },
  { label: 'Enter or leave buggy', actions: ['drive'] },
  { label: 'Set buggy upright', actions: ['recoverVehicle'] },
  { label: 'Field kit', actions: ['inventory'] },
  { label: 'Select placeable', actions: ['slot1', 'slot8'] },
  { label: 'Build', actions: ['build'] },
  { label: 'Rotate', actions: ['rotatePlacement'] },
  { label: 'Place or remove', actions: ['confirm'] },
  { label: 'Deconstruct', actions: ['deconstruct'] },
  { label: 'Menu', actions: ['menu'] },
];

/** The full controls list, shown while the controls-help binding is held or the hint is toggled. */
@Component({
  selector: 'app-controls-overlay',
  templateUrl: './controls-overlay.component.html',
  styleUrl: './controls-overlay.component.scss',
})
export class ControlsOverlayComponent {
  private readonly runtime = inject(GameRuntimeService);
  private readonly labels = inject(BindingLabels);

  public readonly rows = computed(() => {
    const bindings = (this.runtime.settings?.profile() ?? defaultProfile).contexts.gameplay;

    const label = (action: GameplayAction) =>
      bindings[action].map((binding) => this.labels.binding(binding)).join(' / ') ||
      this.labels.action(action);

    return ROWS.map((row) => ({
      label: row.label,
      keys:
        row.actions[0] === 'slot1'
          ? `${label('slot1')}–${label('slot8')}`
          : row.actions.map(label).join(' · '),
    }));
  });
}
