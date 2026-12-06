import { FACTORY_SETTINGS } from '@content/factory';
import { OPENING_SETTINGS } from '@content/opening';
import type { GridCell, PlacementResult, WorldDefinition, WorldView } from '@contracts/world';
import { buildingCells, hasPowerTerminal, powerTerminalPosition } from '@content/machinery-spatial';
import { buildingDistance } from './construction';

export const machineAtCell = (buildings: WorldView['buildings'], cell: GridCell) =>
  buildings.find(
    (b) =>
      hasPowerTerminal(b.buildingId) &&
      buildingCells(b).some(
        (occupied) => occupied.column === cell.column && occupied.row === cell.row,
      ),
  );

export function powerConnectionDistance(
  source: WorldView['buildings'][number],
  target: WorldView['buildings'][number],
): number {
  const a = powerTerminalPosition(source),
    b = powerTerminalPosition(target);
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Shared advisory/authoritative geometry and topology rules. Inventory stays worker-owned. */
export function validatePowerConnection(
  definition: WorldDefinition,
  view: Pick<WorldView, 'player' | 'buildings'> & {
    readonly factory?: Pick<NonNullable<WorldView['factory']>, 'connections'>;
  },
  from: string | null,
  to: string,
): PlacementResult {
  const target = view.buildings.find((b) => b.id === to && hasPowerTerminal(b.buildingId));
  const source =
    from === null
      ? null
      : view.buildings.find((b) => b.id === from && hasPowerTerminal(b.buildingId));
  const cells = target ? buildingCells(target) : [];

  const fail = (reason: PlacementResult['reason']): PlacementResult => ({
    valid: false,
    reason,
    cells,
  });

  if (!target || (from !== null && !source)) return fail('machine-required');
  if (source?.id === target.id) return fail('same-machine');

  const near = (building: WorldView['buildings'][number]) =>
    buildingDistance(definition, view.player.position, building) <= OPENING_SETTINGS.reach + 1e-9;

  if (!near(target) && (!source || !near(source))) return fail('out-of-reach');
  if (source) {
    if (powerConnectionDistance(source, target) > FACTORY_SETTINGS.cableReach)
      return fail('cable-too-long');
    if (
      view.factory?.connections.some(
        (c) =>
          (c.from === source.id && c.to === target.id) ||
          (c.to === source.id && c.from === target.id),
      )
    )
      return fail('already-connected');
  }
  return { valid: true, reason: null, cells };
}
