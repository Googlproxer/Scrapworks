import type { LandHabitat } from '../contracts/environment';
import type { GridCell, WorldDefinition } from '../contracts/world';
import { ENVIRONMENT_SAMPLE_METRES, environmentAddress } from './environment-grid';
import { cellInBounds, cellKey } from './world-grid';
import { terrainHeight, waterAtTile } from './world-terrain';

export function terrainProfile(world: WorldDefinition, x: number, z: number) {
  const dx = (terrainHeight(world, x + 1, z) - terrainHeight(world, x - 1, z)) / 2;
  const dz = (terrainHeight(world, x, z + 1) - terrainHeight(world, x, z - 1)) / 2;
  const length = Math.hypot(dx, dz, 1);
  const rock = Math.min(1, Math.max(0, (terrainHeight(world, x, z) - 9) / 16 + (length - 1) * 2));
  return { dx, dz, length, rock };
}

export interface LandSample {
  readonly chunk: string;
  readonly slot: string;
  readonly area: number;
  readonly habitat: LandHabitat;
  readonly neighbours: readonly GridCell[];
  /** Metres of dry bank touching each authored source. */
  readonly banks: ReadonlyMap<string, number>;
}

const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const samples = new WeakMap<WorldDefinition, Map<string, LandSample | null>>();

/** Lazy, immutable geography shared by worker and presentation. Each edge is owned by its dry tile. */
export function landSample(world: WorldDefinition, cell: GridCell): LandSample | null {
  const { grid } = world;
  const size = grid.metresPerCell;
  const ratio = ENVIRONMENT_SAMPLE_METRES / size;
  const firstX = cell.column * ratio,
    firstZ = cell.row * ratio;
  if (firstX < 0 || firstZ < 0 || firstX >= grid.columns || firstZ >= grid.rows) return null;
  let index = samples.get(world);
  if (!index) samples.set(world, (index = new Map()));
  const key = cellKey(cell);
  const cached = index.get(key);
  if (cached !== undefined) return cached;
  const banks = new Map<string, number>();
  const neighbours = new Map<string, GridCell>();
  let area = 0;
  const endX = Math.min(grid.columns, firstX + ratio),
    endZ = Math.min(grid.rows, firstZ + ratio);
  for (let row = firstZ; row < endZ; row++) {
    for (let column = firstX; column < endX; column++) {
      if (waterAtTile(world, { column, row })) continue;
      area += size ** 2;
      for (const [dx, dz] of directions) {
        const tile = { column: column + dx, row: row + dz };
        if (!cellInBounds(grid, tile)) continue;
        const water = waterAtTile(world, tile);
        if (water) {
          banks.set(water.id, (banks.get(water.id) ?? 0) + size);
        } else if (
          tile.column < firstX ||
          tile.column >= endX ||
          tile.row < firstZ ||
          tile.row >= endZ
        ) {
          const neighbour = {
            column: Math.floor(tile.column / ratio),
            row: Math.floor(tile.row / ratio),
          };
          neighbours.set(cellKey(neighbour), neighbour);
        }
      }
    }
  }
  const x = grid.origin.x + ((firstX + endX) * size) / 2;
  const z = grid.origin.z + ((firstZ + endZ) * size) / 2;
  const habitat = banks.size
    ? 'shoreline'
    : terrainProfile(world, x, z).rock >= 0.35
      ? 'highland'
      : 'valley';
  const result: LandSample | null = area
    ? { ...environmentAddress(cell), area, habitat, neighbours: [...neighbours.values()], banks }
    : null;
  index.set(key, result);
  return result;
}
