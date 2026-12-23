import type { WorldDefinition, WorldEntityDefinition } from '@contracts/world';
import { circleOverlapsCell, footprintCells, worldToCell } from './world-grid';
import { terrainTile } from './world-terrain';

/** Position hash for scattering plants; never consumes the simulation random stream. */
export function terrainHash(x: number, z: number, seed: number): number {
  let value = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ seed;
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

export function terrainSeed(id: string): number {
  let seed = 2166136261;
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
  return seed >>> 0;
}

export function terrainBlockedCells(
  definition: WorldDefinition,
  entities: readonly WorldEntityDefinition[],
): Set<number> {
  const blocked = new Set<number>();
  for (const entity of entities) {
    const anchor = worldToCell(definition.grid, entity.position);
    if (!anchor) continue;
    for (const cell of footprintCells(anchor, entity.footprint, entity.rotation))
      blocked.add(cell.row * definition.grid.columns + cell.column);
  }
  return blocked;
}

/** Includes neighbouring cells touched by a prop's silhouette, not just its root. */
export function scatterFits(
  candidate: { readonly x: number; readonly z: number; readonly radius: number },
  definition: WorldDefinition,
  blocked: Pick<ReadonlySet<number>, 'has'>,
): boolean {
  const grid = definition.grid,
    { x, z, radius } = candidate;
  if (
    x - radius < grid.origin.x ||
    z - radius < grid.origin.z ||
    x + radius > grid.origin.x + grid.columns * grid.metresPerCell ||
    z + radius > grid.origin.z + grid.rows * grid.metresPerCell
  )
    return false;
  const first = worldToCell(grid, { x: x - radius, y: 0, z: z - radius })!;
  const last = {
    column: Math.min(
      grid.columns - 1,
      Math.floor((x + radius - grid.origin.x) / grid.metresPerCell),
    ),
    row: Math.min(grid.rows - 1, Math.floor((z + radius - grid.origin.z) / grid.metresPerCell)),
  };
  for (let row = first.row; row <= last.row; row++)
    for (let column = first.column; column <= last.column; column++) {
      const index = row * grid.columns + column;
      if (
        (blocked.has(index) || terrainTile(definition, { column, row }) === 'water') &&
        circleOverlapsCell(grid, { x, y: 0, z }, radius, { row, column })
      )
        return false;
    }
  return true;
}
