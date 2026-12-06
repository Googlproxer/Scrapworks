import type {
  DepositDefinition,
  Footprint,
  GridCell,
  GridDefinition,
  QuarterTurn,
  WorldPosition,
} from '@contracts/world';

export const SCENE_UNITS_PER_METRE = 100;

export const CONSTRUCTION_METRES_PER_CELL = 1;

/** The authored environment keeps its original cells and physical bounds. */
export function constructionGrid(grid: GridDefinition): GridDefinition {
  return {
    origin: grid.origin,
    columns: (grid.columns * grid.metresPerCell) / CONSTRUCTION_METRES_PER_CELL,
    rows: (grid.rows * grid.metresPerCell) / CONSTRUCTION_METRES_PER_CELL,
    metresPerCell: CONSTRUCTION_METRES_PER_CELL,
  };
}

export function constructionCellInBounds(grid: GridDefinition, cell: GridCell): boolean {
  return cellInBounds(grid, cell) && cell.column + 1 <= grid.columns && cell.row + 1 <= grid.rows;
}

export function depositCell(grid: GridDefinition, deposit: DepositDefinition): GridCell | null {
  const { x, z } = depositCentreOffset(grid, deposit);
  return worldToCell(constructionGrid(grid), {
    x: deposit.position.x + x,
    y: deposit.position.y,
    z: deposit.position.z + z,
  });
}

export function centredDeposit(
  grid: GridDefinition,
  deposit: DepositDefinition,
): DepositDefinition {
  const cell = depositCell(grid, deposit);
  if (!cell) return deposit;
  const centre = cellCenter(constructionGrid(grid), cell);
  const { x, z } = depositCentreOffset(grid, deposit);
  return { ...deposit, position: { x: centre.x - x, y: deposit.position.y, z: centre.z - z } };
}

function depositCentreOffset(grid: GridDefinition, deposit: DepositDefinition) {
  const { width, depth } = deposit.footprint;
  const sideways = deposit.rotation % 2 !== 0;
  return {
    x: (((sideways ? depth : width) - 1) * grid.metresPerCell) / 2,
    z: (((sideways ? width : depth) - 1) * grid.metresPerCell) / 2,
  };
}

export function rotateOffset(x: number, z: number, rotation: QuarterTurn): [number, number] {
  switch (rotation) {
    case 0:
      return [x, z];
    case 1:
      return [z, -x];
    case 2:
      return [-x, -z];
    case 3:
      return [-z, x];
  }
}

export function transformOffset(
  anchor: WorldPosition,
  offset: WorldPosition,
  rotation: QuarterTurn,
): WorldPosition {
  const [x, z] = rotateOffset(offset.x, offset.z, rotation);
  return { x: anchor.x + x, y: anchor.y + offset.y, z: anchor.z + z };
}

export const cellKey = (cell: GridCell): string => `${cell.column},${cell.row}`;

export const groundHeight: (x: number, z: number) => number = () => 0;

export function foundationPosition(grid: GridDefinition, cell: GridCell): WorldPosition {
  const position = cellCenter(grid, cell);
  return { ...position, y: groundHeight(position.x, position.z) };
}

export function sceneToMetres(position: WorldPosition): WorldPosition {
  return { x: position.x / 100, y: position.y / 100, z: position.z / 100 };
}

export function metresToScene(position: WorldPosition): WorldPosition {
  return { x: position.x * 100, y: position.y * 100, z: position.z * 100 };
}

export function worldToCell(grid: GridDefinition, position: WorldPosition): GridCell | null {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.z)) return null;
  const column = Math.floor((position.x - grid.origin.x) / grid.metresPerCell);
  const row = Math.floor((position.z - grid.origin.z) / grid.metresPerCell);
  return cellInBounds(grid, { column, row }) ? { column, row } : null;
}

export function cellInBounds(grid: GridDefinition, cell: GridCell): boolean {
  return (
    Number.isInteger(cell.column) &&
    Number.isInteger(cell.row) &&
    cell.column >= 0 &&
    cell.row >= 0 &&
    cell.column < grid.columns &&
    cell.row < grid.rows
  );
}

export function cellCenter(grid: GridDefinition, cell: GridCell): WorldPosition {
  return {
    x: grid.origin.x + (cell.column + 0.5) * grid.metresPerCell,
    y: 0,
    z: grid.origin.z + (cell.row + 0.5) * grid.metresPerCell,
  };
}

export function footprintCells(
  anchor: GridCell,
  footprint: Footprint,
  rotation: QuarterTurn,
): GridCell[] {
  const width = rotation % 2 ? footprint.depth : footprint.width;
  const depth = rotation % 2 ? footprint.width : footprint.depth;
  const cells: GridCell[] = [];
  for (let row = 0; row < depth; row++) {
    for (let column = 0; column < width; column++)
      cells.push({ column: anchor.column + column, row: anchor.row + row });
  }
  return cells;
}

export function circleOverlapsCell(
  grid: GridDefinition,
  position: WorldPosition,
  radius: number,
  cell: GridCell,
): boolean {
  const minX = grid.origin.x + cell.column * grid.metresPerCell;
  const minZ = grid.origin.z + cell.row * grid.metresPerCell;
  const nearestX = Math.max(minX, Math.min(position.x, minX + grid.metresPerCell));
  const nearestZ = Math.max(minZ, Math.min(position.z, minZ + grid.metresPerCell));
  return (position.x - nearestX) ** 2 + (position.z - nearestZ) ** 2 < radius ** 2;
}

/** Reach is measured to the closest part of a footprint, including corner approaches. */
export function distanceToCell(
  grid: GridDefinition,
  position: WorldPosition,
  cell: GridCell,
): number {
  const minX = grid.origin.x + cell.column * grid.metresPerCell;
  const minZ = grid.origin.z + cell.row * grid.metresPerCell;
  return Math.hypot(
    Math.max(minX - position.x, 0, position.x - minX - grid.metresPerCell),
    Math.max(minZ - position.z, 0, position.z - minZ - grid.metresPerCell),
  );
}
