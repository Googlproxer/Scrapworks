import type {
  BuildingView,
  GridCell,
  WorldDefinition,
  WorldEntityDefinition,
  WorldPosition,
} from '@contracts/world';
import {
  buildingCells,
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
import { terrainHeight, terrainTile } from '@core/world-terrain';

const MAX_FOUNDATION_RISE = 0.5;
const MAX_FOUNDATION_GRADE = Math.tan((10 * Math.PI) / 180);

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
