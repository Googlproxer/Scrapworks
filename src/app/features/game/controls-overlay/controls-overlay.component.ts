import { Component, computed } from '@angular/core';
import { injectControlPrompts, type GameplayAction } from '../../controls/control-prompts';

interface ControlRow {
  readonly label: string;
  readonly actions: readonly GameplayAction[];
  /** Joins the first and last of a run of keys instead of listing two alternatives. */
  readonly range?: boolean;
  /** A mouse gesture that is not a rebindable control. */
  readonly mouse?: string;
}

/** Keyboard and mouse controls in reading order. */
const KEYBOARD_ROWS: readonly ControlRow[] = [
  { label: 'Move', actions: ['move'] },
  { label: 'Sprint', actions: ['sprint'] },
  { label: 'Orbit camera', actions: [], mouse: 'Right-drag' },
  { label: 'Zoom', actions: ['zoomIn', 'zoomOut'], mouse: 'Scroll' },
  { label: 'Salvage (hold)', actions: ['salvage'] },
  { label: 'Toggle salvage', actions: ['toggleSalvage'] },
  { label: 'Inspect or pick up', actions: ['interact'] },
  { label: 'Enter or leave buggy', actions: ['drive'] },
  { label: 'Set buggy upright', actions: ['recoverVehicle'] },
  { label: 'Field kit', actions: ['inventory'] },
  { label: 'Select placeable', actions: ['slot1', 'slot8'], range: true },
  { label: 'Build', actions: ['build'] },
  { label: 'Rotate', actions: ['rotatePlacement'] },
  { label: 'Place or remove', actions: ['confirm'] },
  { label: 'Deconstruct', actions: ['deconstruct'] },
  { label: 'Menu', actions: ['menu'] },
];

/** Controller controls; one contextual button covers what the mouse and several keys do. */
const CONTROLLER_ROWS: readonly ControlRow[] = [
  { label: 'Move', actions: ['move'] },
  { label: 'Sprint', actions: ['sprint'] },
  { label: 'Move cursor', actions: ['aim'] },
  { label: 'Cursor or camera', actions: ['toggleCamera'] },
  { label: 'Zoom', actions: ['zoomIn', 'zoomOut'] },
  { label: 'Salvage (hold)', actions: ['salvage'] },
  { label: 'Toggle salvage', actions: ['toggleSalvage'] },
  { label: 'Inspect or pick up', actions: ['interact'] },
  { label: 'Enter or leave buggy', actions: ['drive'] },
  { label: 'Set buggy upright', actions: ['recoverVehicle'] },
  { label: 'Field kit', actions: ['inventory'] },
  { label: 'Select placeable', actions: ['previousSlot', 'nextSlot'] },
  { label: 'Build', actions: ['build'] },
  { label: 'Rotate', actions: ['rotatePlacementBack', 'rotatePlacement'] },
  { label: 'Place or remove', actions: ['confirm'] },
  { label: 'Deconstruct', actions: ['deconstruct'] },
  { label: 'Menu', actions: ['menu'] },
];

/**
 * The controls list for the device in use, shown while the controls-help binding is held or the
 * hint is toggled.
 */
@Component({
  selector: 'app-controls-overlay',
  templateUrl: './controls-overlay.component.html',
  styleUrl: './controls-overlay.component.scss',
})
export class ControlsOverlayComponent {
  private readonly prompts = injectControlPrompts();

  public readonly rows = computed(() =>
    (this.prompts.controller() ? CONTROLLER_ROWS : KEYBOARD_ROWS).map((row) => ({
      label: row.label,
      keys: [row.actions.map(this.prompts.gameplay).join(row.range ? '–' : ' · '), row.mouse ?? '']
        .filter(Boolean)
        .join(' / '),
    })),
  );
}
