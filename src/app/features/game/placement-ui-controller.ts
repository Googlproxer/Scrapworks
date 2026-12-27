import { computed, signal } from '@angular/core';
import { MACHINERY_SPATIAL } from '@content/machinery-spatial';
import { POWER_TERMINAL_ID } from '@contracts/factory';
import type { GameClientOptions } from '@game/client-api';
import type { PlacementFeedback } from '@contracts/game-client';
import type { CommandSubmission } from '@contracts/session-event';
import type { WorldCommand, WorldDefinition, WorldView } from '@contracts/world';
import { ConstructionIndex } from '@simulation/construction';
import { validateFactoryPlacement } from '@simulation/factory-placement';
import { machineAtCell, validatePowerConnection } from '@simulation/power-connection';

type Placement = Required<NonNullable<GameClientOptions['placement']>>;

interface PlacementUiPorts {
  /** Shown world, which may be a save being prepared. */
  world(): WorldView | null;
  /** The running session's own world. */
  view(): WorldView | undefined;
  definition(): WorldDefinition | undefined;
  submit(command: WorldCommand): CommandSubmission;
}

const placementText = (feedback: PlacementFeedback): string => {
  if (feedback.valid) {
    if (feedback.connection === 'cancel') return 'Choose this machine again to cancel.';
    if (feedback.connection === 'start') return 'Choose a machine to start a power connection.';
    if (feedback.connection === 'end')
      return 'Choose a machine to connect; the first one again cancels.';
    return 'Placement available';
  }
  return {
    'invalid-cell': 'Point at a world cell.',
    'out-of-bounds': 'Choose a cell inside the world.',
    terrain: 'This terrain cannot hold a building.',
    shoreline: 'Rotate the shoreline attachment toward lake water.',
    'deposit-required': 'Cover one highlighted deposit with any of the extractor’s nine tiles.',
    occupied: 'This space is occupied.',
    clearance: 'Keep the marked clearance cells free.',
    'player-overlap': 'Move clear of the machine’s collision body.',
    'out-of-reach': feedback.connection
      ? 'Move within two metres of an endpoint.'
      : 'Stand within two metres of any highlighted footprint tile.',
    'machine-required': 'Point at a placed machine.',
    'same-machine': 'Choose a different machine.',
    'cable-too-long': 'Power connections reach 12 metres, or 40 between two pylons.',
    'already-connected': 'These machines are already connected.',
    unavailable: 'Assign and select a carried placeable on the toolbar.',
  }[feedback.reason ?? 'unavailable'];
};

/** What the toolbar would build, whether it fits, and what the player is told about it. */
export class PlacementUiController {
  private readonly feedbackValue = signal<PlacementFeedback | null>(null);
  public readonly feedback = this.feedbackValue.asReadonly();
  public readonly label = computed(() => {
    const feedback = this.feedback();
    return feedback && placementText(feedback);
  });
  public readonly toolbar = computed(() => this.ports.world()?.opening?.state.toolbar);
  public readonly active = computed(() => {
    const toolbar = this.toolbar();
    return toolbar?.slots[toolbar.active] ?? null;
  });
  private index?: ConstructionIndex;
  private indexedBuildings?: WorldView['buildings'];

  public constructor(private readonly ports: PlacementUiPorts) {}

  public setFeedback(feedback: PlacementFeedback | null): void {
    this.feedbackValue.set(feedback);
  }

  public current(): ReturnType<Placement['current']> {
    const item = this.active();
    return item
      ? {
          key: item,
          slot: this.toolbar()?.active,
          footprint:
            item === 'power-connection'
              ? { width: 1, depth: 1 }
              : MACHINERY_SPATIAL[item].footprint,
        }
      : null;
  }

  public place(...[cell, rotation, anchor]: Parameters<Placement['place']>): void {
    if (this.active() === 'power-connection') {
      const view = this.ports.view();
      const target = view && machineAtCell(view.buildings, cell);
      if (anchor && target)
        this.ports.submit({
          type: 'factory-connect-active',
          from: anchor,
          to: target.id,
          fromPort: POWER_TERMINAL_ID,
          toPort: POWER_TERMINAL_ID,
        });
      return;
    }
    this.ports.submit({ type: 'factory-place-active', cell, rotation });
  }

  public preview(
    ...[cell, rotation, anchor]: Parameters<Placement['preview']>
  ): ReturnType<Placement['preview']> {
    const view = this.ports.view();
    const definition = this.ports.definition();
    if (!view || !definition) return { valid: false, reason: 'unavailable', cells: [] };
    const equipment = this.active();
    if (!equipment) return { valid: false, reason: 'unavailable', cells: [cell] };
    if (equipment === 'power-connection') {
      if (!(view.inventory[equipment] > 0))
        return { valid: false, reason: 'unavailable', cells: [cell] };
      return validatePowerConnection(
        definition,
        view,
        anchor ?? null,
        machineAtCell(view.buildings, cell)?.id ?? '',
      );
    }
    if (this.index?.definition !== definition || this.indexedBuildings !== view.buildings) {
      this.index = new ConstructionIndex(definition, view.buildings);
      this.indexedBuildings = view.buildings;
    }
    const site = validateFactoryPlacement(definition, view, equipment, cell, rotation, this.index);
    return view.inventory[equipment] > 0
      ? site
      : { ...site, valid: false, reason: 'unavailable', invalidCells: site.cells };
  }
}
