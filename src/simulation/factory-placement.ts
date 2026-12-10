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
import {
  buildingDistance,
  buildingFoundation,
  ConstructionIndex,
  makeBuilding,
  shorelineCell,
} from './construction';
import { terrainTile, waterAtTile } from '@core/world-terrain';
import { fitStraightTransport, supportsIncline } from './inclined-transport';
import { pipePlacement } from '@content/environment';
import { conveyorPlacement } from '@content/transport';
import type { ConveyorTurn } from '@contracts/transport';

type FactoryPlacement = PlacementResult & {
  readonly deposit?: string;
  readonly building?: BuildingView;
  readonly turn?: ConveyorTurn;
};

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
  const slopes =
    building.rise === undefined
      ? buildingFoundation(index.definition, building).invalid
      : supportsIncline(index.definition, building)
        ? []
        : cells;
  if (slopes.length) return reject('terrain', slopes);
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
    if (shore === null) return reject('shoreline');
    const { columns } = index.definition.grid;
    const tile = { column: shore % columns, row: Math.floor(shore / columns) };
    if (terrainTile(index.definition, tile) !== 'water') return reject('shoreline');
    const source = waterAtTile(index.definition, tile);
    if (source && Math.abs(building.position.y - source.elevation) > 1.5)
      return reject('shoreline');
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
  turnOf: (id: string) => ConveyorTurn = () => 'straight',
): FactoryPlacement {
  if (
    !Number.isInteger(cell.column) ||
    !Number.isInteger(cell.row) ||
    !Number.isInteger(rotation) ||
    rotation < 0 ||
    rotation > 3
  )
    return { valid: false, reason: 'invalid-cell', cells: [] };
  let building = makeBuilding(index.definition, 'preview', equipment, cell, rotation);
  let turn: ConveyorTurn = 'straight';
  if (index.definition.landscape) {
    if (equipment === 'pipe') {
      const shape = pipePlacement(building, (target) => index.buildingAt(target));
      building = { ...building, rotation: shape.rotation, pipeTurn: shape.turn };
    } else if (equipment === 'conveyor') {
      const shape = conveyorPlacement(cell, rotation, (target) => {
        const neighbor = index.buildingAt(target);
        if (neighbor?.buildingId === 'conveyor')
          return { rotation: neighbor.rotation, turn: turnOf(neighbor.id) };
        return undefined;
      });
      building = { ...building, rotation: shape.rotation };
      turn = shape.turn;
    }
    building = fitStraightTransport(index, building, turn, turnOf);
  }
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
  return index.definition.landscape
    ? {
        ...site,
        building,
        turn,
        pose: { position: building.position, rotation: building.rotation, rise: building.rise },
      }
    : site;
}

export function validateFactoryPlacement(
  definition: WorldDefinition,
  view: Pick<WorldView, 'player' | 'buildings' | 'deposits' | 'factory'>,
  equipment: PlaceableKind,
  cell: GridCell,
  rotation: QuarterTurn,
  index = new ConstructionIndex(definition, view.buildings),
): FactoryPlacement {
  return validateIndexedPlacement(
    index,
    view.player,
    equipment,
    cell,
    rotation,
    (id) => view.deposits.some((deposit) => deposit.id === id && deposit.quantity > 0),
    undefined,
    (id) =>
      view.factory?.transport?.segments.find((segment) => segment.id === id)?.turn ?? 'straight',
  );
}
