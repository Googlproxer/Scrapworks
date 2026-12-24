import type { Garden } from '@contracts/environment';
import type { WorldDefinition, GridDefinition } from '@contracts/world';
import { scatterFits, terrainHash, terrainSeed } from '@core/terrain-scatter';
import { gardenAt } from '@core/tree-sites';
import { worldToCell } from '@core/world-grid';
import { terrainWaterAt } from '@core/world-terrain';
import { kaykitScatter } from '../../../../art/world/kaykit-forest-v1/runtime/meshes';

export interface ScatterCandidate {
  readonly x: number;
  readonly z: number;
  readonly cell: number;
  readonly model: number;
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly rank: number;
  readonly tint: number;
  readonly chunk: string;
}

/** The part of the world to lay out, in metres. The far edges belong to the next patch. */
export interface PatchBounds {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
}

export interface FlowerCandidate {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly height: number;
  /** Land health, from 0 to 1, that the flower needs before it appears. */
  readonly rank: number;
  readonly colour: string;
}

export function terrainNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x),
    iz = Math.floor(z);
  const fx = x - ix,
    fz = z - iz;
  const u = fx * fx * (3 - 2 * fx),
    v = fz * fz * (3 - 2 * fz);
  const a = terrainHash(ix, iz, seed),
    b = terrainHash(ix + 1, iz, seed);
  const c = terrainHash(ix, iz + 1, seed),
    d = terrainHash(ix + 1, iz + 1, seed);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

export function createTerrainScatter(
  definition: WorldDefinition,
  bounds?: PatchBounds,
): readonly ScatterCandidate[] {
  const seed = terrainSeed(definition.id),
    grid = definition.grid;
  const samples: ScatterCandidate[] = [];
  for (const [kind, baseSpacing, salt] of [
    ['rock', 1.15, 103],
    ['grass', 0.58, 241],
    ['shrub', 1.85, 977],
  ] as const) {
    const spacing = bounds ? baseSpacing * (kind === 'rock' ? 2.7 : 1.9) : baseSpacing;
    const models = kaykitScatter
      .map((model, index) => ({ model, index }))
      .filter(({ model }) => model.kind === kind);
    const firstRow = bounds ? Math.max(0, Math.floor((bounds.minZ - grid.origin.z) / spacing)) : 0;
    const firstColumn = bounds
      ? Math.max(0, Math.floor((bounds.minX - grid.origin.x) / spacing))
      : 0;
    const endRow = Math.ceil(
      (bounds ? bounds.maxZ - grid.origin.z : grid.rows * grid.metresPerCell) / spacing,
    );
    const endColumn = Math.ceil(
      (bounds ? bounds.maxX - grid.origin.x : grid.columns * grid.metresPerCell) / spacing,
    );
    for (let row = firstRow; row < endRow; row++)
      for (let column = firstColumn; column < endColumn; column++) {
        const random = (stream: number) => terrainHash(column, row, seed ^ (salt + stream * 7919));

        const x = grid.origin.x + (column + 0.12 + random(1) * 0.76) * spacing;
        const z = grid.origin.z + (row + 0.12 + random(2) * 0.76) * spacing;
        if (bounds && (x < bounds.minX || x >= bounds.maxX || z < bounds.minZ || z >= bounds.maxZ))
          continue;
        const cell = worldToCell(grid, { x, y: 0, z });
        if (!cell || terrainWaterAt(definition, x, z)) continue;
        const patch = terrainNoise(
          (x + 3.71) / (kind === 'rock' ? 7.7 : 4.7),
          (z - 2.13) / 5.9,
          seed ^ salt,
        );
        const occupancy =
          kind === 'grass'
            ? 0.3 + 0.65 * patch
            : kind === 'rock'
              ? 0.16 + 0.28 * patch
              : 0.08 + 0.12 * patch;
        if (random(3) > occupancy) continue;
        const model = models[Math.floor(random(4) * models.length)].index;
        const width =
          kind === 'rock'
            ? 0.12 + random(5) * 0.27
            : kind === 'grass'
              ? 0.18 + random(5) * 0.18
              : 0.38 + random(5) * 0.24;
        const height =
          kind === 'rock'
            ? 0.055 + random(6) * 0.12
            : kind === 'grass'
              ? 0.14 + random(6) * 0.17
              : 0.23 + random(6) * 0.2;
        const candidate: ScatterCandidate = {
          x,
          z,
          cell: cell.row * grid.columns + cell.column,
          model,
          yaw: random(7) * Math.PI * 2,
          width,
          height,
          radius: width * 0.55 + 0.07,
          rank:
            kind === 'rock'
              ? 0
              : kind === 'grass'
                ? 0.07 + random(8) * 0.69
                : 0.4 + random(8) * 0.48,
          tint: random(9),
          chunk: `${Math.floor((x - grid.origin.x) / 8)}:${Math.floor((z - grid.origin.z) / 8)}`,
        };
        if (Math.hypot(x - definition.spawn.x, z - definition.spawn.z) < 0.65 + candidate.radius)
          continue;
        if (scatterFits(candidate, definition, new Set())) samples.push(candidate);
      }
  }
  return samples;
}

/** Cream, coral and yellow, from the shared palette in the art bible. */
const FLOWER_COLOURS = ['#f1e1bd', '#ea8054', '#f4ce72'] as const;
const FLOWER_SPACING = 1.2;
const FLOWER_CHANCE = 0.4;

/** Ground a flower keeps free around its stem. */
export const FLOWER_RADIUS = 0.15;

/** The flowers that recovered land grows in the gardens reaching one patch. */
export function createGardenFlowers(
  definition: WorldDefinition,
  { minX, minZ, maxX, maxZ }: PatchBounds,
  gardens: readonly Garden[],
): readonly FlowerCandidate[] {
  const near = gardens.filter(
    ({ x, z, radius }) =>
      x + radius >= minX && x - radius < maxX && z + radius >= minZ && z - radius < maxZ,
  );
  const flowers: FlowerCandidate[] = [];
  if (!near.length) return flowers;
  const { origin } = definition.grid;
  const seed = terrainSeed(definition.id);
  const lastRow = Math.floor((maxZ - origin.z) / FLOWER_SPACING),
    lastColumn = Math.floor((maxX - origin.x) / FLOWER_SPACING);
  for (let row = Math.floor((minZ - origin.z) / FLOWER_SPACING); row <= lastRow; row++)
    for (
      let column = Math.floor((minX - origin.x) / FLOWER_SPACING);
      column <= lastColumn;
      column++
    ) {
      const random = (stream: number) => terrainHash(column, row, seed ^ (4517 + stream * 7919));

      const x = origin.x + (column + random(0)) * FLOWER_SPACING,
        z = origin.z + (row + random(1)) * FLOWER_SPACING;
      if (x < minX || x >= maxX || z < minZ || z >= maxZ) continue;
      if (random(2) >= FLOWER_CHANCE || !gardenAt(near, x, z)) continue;
      if (terrainWaterAt(definition, x, z)) continue;
      if (!scatterFits({ x, z, radius: FLOWER_RADIUS }, definition, new Set())) continue;
      flowers.push({
        x,
        z,
        yaw: random(3) * Math.PI * 2,
        height: 0.2 + random(4) * 0.15,
        rank: 0.35 + random(5) * 0.4,
        colour: FLOWER_COLOURS[Math.floor(random(6) * FLOWER_COLOURS.length)],
      });
    }
  return flowers;
}

/** Shared corner averages keep neighbouring quads continuous at health boundaries. */
export function cornerHealth(
  grid: GridDefinition,
  terrain: readonly string[],
  health: readonly number[],
  column: number,
  row: number,
): number {
  let sum = 0,
    count = 0;
  for (let dz = -1; dz <= 0; dz++)
    for (let dx = -1; dx <= 0; dx++) {
      const x = column + dx,
        z = row + dz;
      if (x < 0 || z < 0 || x >= grid.columns || z >= grid.rows) continue;
      const index = z * grid.columns + x;
      if (terrain[index] === 'water') continue;
      sum += Math.max(0, Math.min(100, health[index] ?? 0));
      count++;
    }
  return count ? sum / count / 100 : 0;
}
