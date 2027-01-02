import type { LandHabitat } from '../contracts/environment';
import type { GridCell, WorldDefinition } from '../contracts/world';
import { ENVIRONMENT_SAMPLE_METRES, environmentAddress } from './environment-grid';
import { cellInBounds, cellKey } from './world-grid';
import { terrainHeight, waterAtTile } from './world-terrain';

/** Heights are averaged over a square reaching this far each way, from points on a coarse lattice. */
const SURROUNDINGS_REACH = 64;
const LATTICE = 16;

interface Surroundings {
  readonly stride: number;
  readonly means: Float64Array;
}

const surroundings = new WeakMap<WorldDefinition, Surroundings>();

/** Each value's mean with its neighbours along one axis. Places past the edge are left out. */
function averaged(values: Float64Array, stride: number, along: 'columns' | 'rows'): Float64Array {
  const reach = SURROUNDINGS_REACH / LATTICE;
  const lines = values.length / stride;
  const [step, count] = along === 'columns' ? [1, stride] : [stride, lines];
  return values.map((_, index) => {
    const place = along === 'columns' ? index % stride : Math.floor(index / stride);
    const first = Math.max(0, place - reach),
      last = Math.min(count - 1, place + reach);
    let sum = 0;
    for (let other = first; other <= last; other++) sum += values[index + (other - place) * step];
    return sum / (last - first + 1);
  });
}

function surroundingsOf(world: WorldDefinition): Surroundings {
  const cached = surroundings.get(world);
  if (cached) return cached;
  const { origin, columns, rows, metresPerCell } = world.grid;
  const stride = Math.ceil((columns * metresPerCell) / LATTICE) + 1;
  const lines = Math.ceil((rows * metresPerCell) / LATTICE) + 1;
  const heights = Float64Array.from({ length: stride * lines }, (_, index) =>
    terrainHeight(
      world,
      origin.x + (index % stride) * LATTICE,
      origin.z + Math.floor(index / stride) * LATTICE,
    ),
  );
  const means = averaged(averaged(heights, stride, 'columns'), stride, 'rows');
  const result = { stride, means };
  surroundings.set(world, result);
  return result;
}

/** Mean height of the land around a point, so that high ground is high on any map. */
export function surroundingHeight(world: WorldDefinition, x: number, z: number): number {
  const { stride, means } = surroundingsOf(world);
  const lines = means.length / stride;
  const u = Math.max(0, Math.min(stride - 1, (x - world.grid.origin.x) / LATTICE));
  const v = Math.max(0, Math.min(lines - 1, (z - world.grid.origin.z) / LATTICE));
  const column = Math.min(Math.floor(u), stride - 2),
    row = Math.min(Math.floor(v), lines - 2);
  const dx = u - column,
    dz = v - row;
  const a = row * stride + column;
  const south = means[a] + (means[a + 1] - means[a]) * dx;
  const north = means[a + stride] + (means[a + stride + 1] - means[a + stride]) * dx;
  return south + (north - south) * dz;
}

/** Slope at a point. `length` is the surface normal's length over its height, 1 on level ground. */
export function terrainSlope(world: WorldDefinition, x: number, z: number) {
  const dx = (terrainHeight(world, x + 1, z) - terrainHeight(world, x - 1, z)) / 2;
  const dz = (terrainHeight(world, x, z + 1) - terrainHeight(world, x, z - 1)) / 2;
  return { dx, dz, length: Math.hypot(dx, dz, 1) };
}

/** Slope, and how rocky the ground is from 0 to 1: steep ground and ground above its surroundings. */
export function terrainProfile(world: WorldDefinition, x: number, z: number) {
  const slope = terrainSlope(world, x, z);
  const above = terrainHeight(world, x, z) - surroundingHeight(world, x, z);
  const rock = Math.min(1, Math.max(0, above / 16 + (slope.length - 1) * 2));
  return { ...slope, rock };
}

/** Rockiness from which land counts as highland: 5.6 m above its surroundings, or about 32 degrees. */
const HIGHLAND_ROCK = 0.35;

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
    : terrainProfile(world, x, z).rock >= HIGHLAND_ROCK
      ? 'highland'
      : 'valley';
  const result: LandSample | null = area
    ? { ...environmentAddress(cell), area, habitat, neighbours: [...neighbours.values()], banks }
    : null;
  index.set(key, result);
  return result;
}
