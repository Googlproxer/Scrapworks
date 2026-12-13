import type {
  BuildingView,
  GridCell,
  WorldDefinition,
  WorldEntityDefinition,
  WorldPosition,
} from '@contracts/world';
import {
  buildingCells,
  buildingPort,
  clearanceCells,
  MACHINERY_SPATIAL,
  shorelinePosition,
} from '@content/machinery-spatial';
import {
  cellCenter,
  cellKey,
  constructionGrid,
  depositCell,
  distanceToCell,
  footprintCells,
  foundationPosition,
  worldToCell,
} from '@core/world-grid';
import {
  MAX_WADING_DEPTH,
  terrainHeight,
  terrainTile,
  terrainWaterAt,
  waterAtTile,
} from '@core/world-terrain';

const MAX_FOUNDATION_RISE = 0.5;
const MAX_FOUNDATION_GRADE = Math.tan((10 * Math.PI) / 180);
const PREFERRED_INTAKE_DEPTH = 0.12;

export function buildingFoundation(definition: WorldDefinition, building: BuildingView) {
  if (!definition.landscape) return { height: 0, invalid: [] };
  const { origin } = definition.grid;
  const supports = buildingCells(building).map((cell) => {
    const x = origin.x + cell.column,
      z = origin.z + cell.row;
    const a = terrainHeight(definition, x, z),
      b = terrainHeight(definition, x + 1, z);
    const c = terrainHeight(definition, x, z + 1),
      d = terrainHeight(definition, x + 1, z + 1);
    const grade = Math.max(Math.hypot(b - a, d - b), Math.hypot(d - c, c - a));
    return { cell, minimum: Math.min(a, b, c, d), maximum: Math.max(a, b, c, d), grade };
  });
  const height = Math.max(...supports.map((support) => support.maximum));
  const invalid = supports
    .filter(
      ({ minimum, grade }) =>
        height - minimum > MAX_FOUNDATION_RISE || grade > MAX_FOUNDATION_GRADE,
    )
    .map(({ cell }) => cell);
  return { height, invalid };
}

export function authoredCellAt(
  definition: WorldDefinition,
  position: WorldPosition,
): number | null {
  const cell = worldToCell(definition.grid, position);
  return cell ? cell.row * definition.grid.columns + cell.column : null;
}

export function shorelineCell(definition: WorldDefinition, building: BuildingView): number | null {
  const position = shorelinePosition(building);
  return position ? authoredCellAt(definition, position) : null;
}

export const SHORELINE_REACH_METRES = 1.5;

const shorelineOffsets = Array.from({ length: SHORELINE_REACH_METRES * 8 + 1 }, (_, i) => i / 8)
  .flatMap((forward) =>
    [0, -0.2, 0.2, -0.4, 0.4].map((lateral) => ({ forward: Math.max(0.025, forward), lateral })),
  )
  .sort((a, b) => Math.hypot(a.forward, a.lateral) - Math.hypot(b.forward, b.lateral));

/** A short intake can reach nearby shallow water, including across the corner of a tile. */
export function landscapeShoreline(
  definition: WorldDefinition,
  building: BuildingView,
): { id: string; intake?: WorldPosition } | undefined {
  if (!definition.landscape) return undefined;
  const mouth = shorelinePosition(building);
  if (!mouth) return undefined;
  const tile = worldToCell(definition.grid, mouth);
  const direct = tile && waterAtTile(definition, tile);
  if (direct && !direct.terrainShore && Math.abs(building.position.y - direct.elevation) <= 1.5)
    return { id: direct.id };
  if (!definition.landscape.water.some((source) => source.terrainShore)) return undefined;
  const port = buildingPort(building, 'front', 0)!;
  const { column, row } = port.direction;
  let best: { id: string; intake: WorldPosition } | undefined;
  let bestDepth = 0;
  for (const { forward, lateral } of shorelineOffsets) {
    const x = port.position.x + column * forward + row * lateral;
    const z = port.position.z + row * forward - column * lateral;
    const water = terrainWaterAt(definition, x, z);
    if (
      !water ||
      water.depth > MAX_WADING_DEPTH ||
      Math.abs(building.position.y - water.source.elevation) > 1.5
    )
      continue;
    if ((best && water.source.id !== best.id) || water.depth <= bestDepth) continue;
    const connection = {
      id: water.source.id,
      intake: {
        x,
        y: water.source.elevation - Math.min(PREFERRED_INTAKE_DEPTH, water.depth / 2),
        z,
      },
    };
    if (water.depth >= PREFERRED_INTAKE_DEPTH) return connection;
    best = connection;
    bestDepth = water.depth;
  }
  return best;
}

export function makeBuilding(
  definition: WorldDefinition,
  id: string,
  buildingId: BuildingView['buildingId'],
  cell: GridCell,
  rotation: BuildingView['rotation'],
): BuildingView {
  const building: BuildingView = {
    id,
    buildingId,
    cell: { ...cell },
    rotation,
    position: foundationPosition(constructionGrid(definition.grid), cell),
    footprint: { ...MACHINERY_SPATIAL[buildingId].footprint },
  };
  const { height } = buildingFoundation(definition, building);
  return { ...building, position: { ...building.position, y: height } };
}

export function buildingDistance(
  definition: WorldDefinition,
  position: WorldPosition,
  building: BuildingView,
): number {
  const grid = constructionGrid(definition.grid);
  return Math.min(...buildingCells(building).map((cell) => distanceToCell(grid, position, cell)));
}

/** Project the authored footprint by area without changing its collider, pose or ID. */
export function authoredReservation(
  definition: WorldDefinition,
  entity: WorldEntityDefinition,
): GridCell[] {
  const anchor = worldToCell(definition.grid, entity.position);
  if (!anchor) return [];
  const scale = definition.grid.metresPerCell / constructionGrid(definition.grid).metresPerCell;
  return footprintCells(anchor, entity.footprint, entity.rotation).flatMap((cell) => {
    const result: GridCell[] = [];
    for (let row = Math.floor(cell.row * scale); row < (cell.row + 1) * scale; row++)
      for (
        let column = Math.floor(cell.column * scale);
        column < (cell.column + 1) * scale;
        column++
      )
        result.push({ column, row });
    return result;
  });
}

export class ConstructionIndex {
  public readonly grid;
  private readonly blockers = new Set<string>();
  private readonly buildings = new Map<string, BuildingView>();
  private readonly buildingIds = new Set<string>();
  private readonly clearance = new Set<string>();
  private readonly depositIds = new Map<string, string[]>();

  public constructor(
    public readonly definition: WorldDefinition,
    buildings: Iterable<BuildingView> = [],
  ) {
    this.grid = constructionGrid(definition.grid);
    for (const blocker of definition.blockers)
      for (const cell of authoredReservation(definition, blocker)) this.blockers.add(cellKey(cell));
    for (const deposit of definition.deposits) {
      const cell = depositCell(definition.grid, deposit);
      if (!cell) continue;
      const key = cellKey(cell);
      const ids = this.depositIds.get(key);
      if (ids) ids.push(deposit.id);
      else this.depositIds.set(key, [deposit.id]);
    }
    for (const building of buildings) this.add(building);
  }

  public add(building: BuildingView): void {
    this.buildingIds.add(building.id);
    for (const cell of buildingCells(building)) this.buildings.set(cellKey(cell), building);
    for (const cell of clearanceCells(building)) this.clearance.add(cellKey(cell));
  }

  public remove(building: BuildingView): void {
    this.buildingIds.delete(building.id);
    for (const cell of buildingCells(building)) this.buildings.delete(cellKey(cell));
    for (const cell of clearanceCells(building)) this.clearance.delete(cellKey(cell));
  }

  public buildingAt(cell: GridCell): BuildingView | undefined {
    return this.buildings.get(cellKey(cell));
  }

  public hasBuilding(id: string): boolean {
    return this.buildingIds.has(id);
  }

  public blocked(cell: GridCell): boolean {
    return this.blockers.has(cellKey(cell)) || this.buildings.has(cellKey(cell));
  }

  public needsClearance(cell: GridCell): boolean {
    return this.clearance.has(cellKey(cell));
  }

  public depositsAt(cell: GridCell): readonly string[] {
    return this.depositIds.get(cellKey(cell)) ?? [];
  }

  public terrainAt(cell: GridCell): string | undefined {
    const tile = worldToCell(this.definition.grid, cellCenter(this.grid, cell));
    return tile ? terrainTile(this.definition, tile) : undefined;
  }
}
