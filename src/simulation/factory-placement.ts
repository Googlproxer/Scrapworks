import { isExtractor, type PlaceableKind } from '@contracts/factory';
import type {
  BuildingView,
  GridCell,
  PlacementResult,
  QuarterTurn,
  WorldDefinition,
  WorldView,
} from '@contracts/world';
import { buildingCells, buildingColliders, clearanceCells } from '@content/machinery-spatial';
import {
  cellCenter,
  circleOverlapsCell,
  constructionCellInBounds,
  worldToCell,
} from '@core/world-grid';
import { OPENING_SETTINGS } from '@content/opening';
import { PLAYER_RADIUS } from './world-rules';
import {
  buildingDistance,
  buildingFoundation,
  ConstructionIndex,
  landscapeShoreline,
  makeBuilding,
  shorelineCell,
} from './construction';
import { MAX_WADING_DEPTH, terrainTile, terrainWaterAt, waterAtTile } from '@core/world-terrain';
import { fitStraightTransport, supportsIncline } from './inclined-transport';
import { pipePlacement } from '@content/environment';
import { conveyorPlacement } from '@content/transport';
import { vehicleHeading, vehicleOverlapsBox } from '@content/vehicles';
import { nearestPylon } from './power-connection';
import type { ConveyorTurn } from '@contracts/transport';
import type { VehicleView } from '@contracts/vehicle';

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
  const { definition } = index;
  const shorelineMachine =
    building.buildingId === 'water-pump' || building.buildingId === 'water-return';
  const water = cells.filter((cell) => {
    if (!shorelineMachine || !definition.landscape) return index.terrainAt(cell) === 'water';
    const centre = cellCenter(index.grid, cell);
    const tile = worldToCell(definition.grid, centre);
    const source = tile && waterAtTile(definition, tile);
    if (source && !source.terrainShore) return true;
    const half = index.grid.metresPerCell / 2;
    return [
      [-half, -half],
      [half, -half],
      [-half, half],
      [half, half],
    ].some(
      ([dx, dz]) =>
        (terrainWaterAt(definition, centre.x + dx, centre.z + dz)?.depth ?? 0) > MAX_WADING_DEPTH,
    );
  });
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
  if (shorelineMachine) {
    if (definition.landscape) {
      if (!landscapeShoreline(definition, building)) return reject('shoreline');
    } else {
      const shore = shorelineCell(definition, building);
      if (shore === null) return reject('shoreline');
      const { columns } = definition.grid;
      if (
        terrainTile(definition, { column: shore % columns, row: Math.floor(shore / columns) }) !==
        'water'
      )
        return reject('shoreline');
    }
  }
  const deposits = new Set(cells.flatMap((cell) => index.depositsAt(cell).filter(hasDeposit)));
  if (isExtractor(building.buildingId)) {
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

/** Where a vehicle stands, which nothing may be built on. */
export type ParkedVehicle = Pick<VehicleView, 'model' | 'position' | 'rotation'>;

export function validateIndexedPlacement(
  index: ConstructionIndex,
  player: WorldView['player'],
  equipment: BuildingView['buildingId'],
  cell: GridCell,
  rotation: QuarterTurn,
  hasDeposit: (id: string) => boolean,
  reach: number = OPENING_SETTINGS.reach,
  turnOf: (id: string) => ConveyorTurn = () => 'straight',
  vehicles: Iterable<ParkedVehicle> = [],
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
  if (equipment === 'pipe') {
    const shape = pipePlacement(building, (target) => index.buildingAt(target));
    building = { ...building, rotation: shape.rotation, pipeTurn: shape.turn };
    turn = shape.turn;
  } else if (equipment === 'conveyor') {
    const shape = conveyorPlacement(cell, rotation, (target) => index.buildingAt(target), turnOf);
    building = { ...building, rotation: shape.rotation };
    turn = shape.turn;
  }
  building = fitStraightTransport(index, building, turn, turnOf);
  const site = checkConstructionSite(index, building, hasDeposit);
  if (!site.valid) return site;
  if (buildingDistance(index.definition, player.position, building) > reach + 1e-9)
    return { ...site, valid: false, reason: 'out-of-reach', invalidCells: site.cells };
  const parked = Array.from(vehicles);
  for (const collider of buildingColliders(building)) {
    if (collider.shape !== 'box') continue;
    if (
      parked.some(({ model, position, rotation }) =>
        vehicleOverlapsBox(model, position, vehicleHeading(rotation), collider),
      )
    )
      return { ...site, valid: false, reason: 'occupied', invalidCells: site.cells };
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
  return {
    ...site,
    building,
    turn,
    pose: {
      position: building.position,
      rotation: building.rotation,
      rise: building.rise,
      turn: equipment === 'conveyor' || equipment === 'pipe' ? turn : undefined,
    },
  };
}

export function validateFactoryPlacement(
  definition: WorldDefinition,
  view: Pick<WorldView, 'player' | 'buildings' | 'deposits' | 'factory' | 'vehicles'>,
  equipment: PlaceableKind,
  cell: GridCell,
  rotation: QuarterTurn,
  index = new ConstructionIndex(definition, view.buildings),
): FactoryPlacement {
  const placement = validateIndexedPlacement(
    index,
    view.player,
    equipment,
    cell,
    rotation,
    (id) => view.deposits.some((deposit) => deposit.id === id && deposit.quantity > 0),
    undefined,
    (id) =>
      view.factory?.transport?.segments.find((segment) => segment.id === id)?.turn ?? 'straight',
    view.vehicles,
  );
  if (equipment !== 'power-pylon' || !placement.building) return placement;
  return { ...placement, link: nearestPylon(view.buildings, placement.building)?.id };
}
