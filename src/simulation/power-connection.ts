import { FACTORY_SETTINGS } from '@content/factory';
import { OPENING_SETTINGS } from '@content/opening';
import type { GridCell, PlacementResult, WorldDefinition, WorldView } from '@contracts/world';
import {
  buildingCells,
  cableEnds,
  hasPowerTerminal,
  isPylonSpan,
} from '@content/machinery-spatial';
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
  const [a, b] = cableEnds(source, target);
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Whether one cable can join two buildings: far between pylons, short to anything else. */
export const cableReaches = (
  source: WorldView['buildings'][number],
  target: WorldView['buildings'][number],
): boolean =>
  powerConnectionDistance(source, target) <=
  (isPylonSpan(source, target) ? FACTORY_SETTINGS.pylonReach : FACTORY_SETTINGS.cableReach);

/** The pylon a new one is wired to when it is placed, so a line grows without wiring each span. */
export function nearestPylon(
  buildings: Iterable<WorldView['buildings'][number]>,
  pylon: WorldView['buildings'][number],
): WorldView['buildings'][number] | undefined {
  let nearest: WorldView['buildings'][number] | undefined;
  let shortest = Infinity;
  for (const building of buildings) {
    if (building.id === pylon.id || !isPylonSpan(building, pylon)) continue;
    const distance = powerConnectionDistance(building, pylon);
    if (distance >= shortest || !cableReaches(building, pylon)) continue;
    nearest = building;
    shortest = distance;
  }
  return nearest;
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
    if (!cableReaches(source, target)) return fail('cable-too-long');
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
