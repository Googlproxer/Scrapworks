import type { PlaceableKind } from '@contracts/factory';
import type {
  BuildingView,
  GridCell,
  PlacementResult,
  QuarterTurn,
  WorldDefinition,
  WorldView,
} from '@contracts/world';
import { buildingCells, buildingColliders, clearanceCells } from '@content/machinery-spatial';
import { circleOverlapsCell, constructionCellInBounds } from '@core/world-grid';
import { OPENING_SETTINGS } from '@content/opening';
import { PLAYER_RADIUS } from './world-rules';
import { buildingDistance, ConstructionIndex, makeBuilding, shorelineCell } from './construction';

type FactoryPlacement = PlacementResult & { readonly deposit?: string };

export function checkConstructionSite(
  index: ConstructionIndex,
  building: BuildingView,
  hasDeposit: (id: string) => boolean,
): FactoryPlacement {
  const cells = buildingCells(building);
  const clearance = clearanceCells(building);
  const geometry = { cells, clearanceCells: clearance };

  const reject = (
    reason: PlacementResult['reason'],
    invalidCells: readonly GridCell[] = cells,
  ): FactoryPlacement => ({ valid: false, reason, ...geometry, invalidCells });

  const bounds = cells.filter((cell) => !constructionCellInBounds(index.grid, cell));
  if (bounds.length) return reject('out-of-bounds', bounds);
  const water = cells.filter((cell) => index.terrainAt(cell) === 'water');
  if (water.length) return reject('terrain', water);
  const blocked = cells.filter((cell) => index.blocked(cell));
  if (blocked.length) return reject('occupied', blocked);
  const conflicts = [
    ...cells.filter((cell) => index.needsClearance(cell)),
    ...clearance.filter(
      (cell) =>
        !constructionCellInBounds(index.grid, cell) ||
        index.blocked(cell) ||
        index.needsClearance(cell) ||
        index.depositsAt(cell).some(hasDeposit),
    ),
  ];
  if (conflicts.length) return reject('clearance', conflicts);
  if (building.buildingId === 'water-pump' || building.buildingId === 'water-return') {
    const shore = shorelineCell(index.definition, building);
    if (shore === null || index.definition.terrain[shore] !== 'water') return reject('shoreline');
  }
  const deposits = new Set(cells.flatMap((cell) => index.depositsAt(cell).filter(hasDeposit)));
  if (building.buildingId === 'extractor') {
    const deposit = deposits.size === 1 ? [...deposits][0] : undefined;
    if (!deposit) return reject('deposit-required');
    return { valid: true, reason: null, ...geometry, deposit };
  }
  if (deposits.size)
    return reject(
      'occupied',
      cells.filter((cell) => index.depositsAt(cell).some(hasDeposit)),
    );
  return { valid: true, reason: null, ...geometry };
}

export function validateIndexedPlacement(
  index: ConstructionIndex,
  player: WorldView['player'],
  equipment: BuildingView['buildingId'],
  cell: GridCell,
  rotation: QuarterTurn,
  hasDeposit: (id: string) => boolean,
  reach: number = OPENING_SETTINGS.reach,
): FactoryPlacement {
  if (
    !Number.isInteger(cell.column) ||
    !Number.isInteger(cell.row) ||
    !Number.isInteger(rotation) ||
    rotation < 0 ||
    rotation > 3
  )
    return { valid: false, reason: 'invalid-cell', cells: [] };
  const building = makeBuilding(index.definition, 'preview', equipment, cell, rotation);
  const site = checkConstructionSite(index, building, hasDeposit);
  if (!site.valid) return site;
  if (buildingDistance(index.definition, player.position, building) > reach + 1e-9)
    return { ...site, valid: false, reason: 'out-of-reach', invalidCells: site.cells };
  for (const collider of buildingColliders(building)) {
    if (collider.shape !== 'box') continue;
    const dx = Math.max(0, Math.abs(player.position.x - collider.center.x) - collider.width / 2);
    const dz = Math.max(0, Math.abs(player.position.z - collider.center.z) - collider.depth / 2);
    if (dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS - 1e-10)
      return {
        ...site,
        valid: false,
        reason: 'player-overlap',
        invalidCells: site.cells.filter((cell) =>
          circleOverlapsCell(index.grid, player.position, PLAYER_RADIUS, cell),
        ),
      };
  }
  return site;
}

export function validateFactoryPlacement(
  definition: WorldDefinition,
  view: Pick<WorldView, 'player' | 'buildings' | 'deposits'>,
  equipment: PlaceableKind,
  cell: GridCell,
  rotation: QuarterTurn,
  index = new ConstructionIndex(definition, view.buildings),
): FactoryPlacement {
  return validateIndexedPlacement(index, view.player, equipment, cell, rotation, (id) =>
    view.deposits.some((deposit) => deposit.id === id && deposit.quantity > 0),
  );
}
