import type {
  ElevationChunk,
  GridDefinition,
  WorldDefinition,
  WorldLandscape,
} from '../../src/contracts/world.ts';
import { assertWorldDefinition } from '../../src/contracts/world.ts';
import { WORLD_CHUNK_METRES } from '../../src/core/world-terrain.ts';

export interface TerrainSource {
  readonly version: 1;
  readonly columns: number;
  readonly rows: number;
  readonly landscape: WorldLandscape;
  readonly provenance?: {
    readonly generator: string;
    readonly appVersion: string;
    readonly verticalOffsetM: number;
    readonly sourceHash: string;
  };
}

/** Split the inclusive vertex grid into patches which own quads and share their last row and column. */
export function chunkElevation(
  samples: readonly number[],
  columns: number,
  rows: number,
  metresPerSample: number,
): ElevationChunk[] {
  const chunkSize = WORLD_CHUNK_METRES / metresPerSample;
  const stride = columns + 1;
  const chunks: ElevationChunk[] = [];
  for (let z = 0; z < rows; z += chunkSize) {
    for (let x = 0; x < columns; x += chunkSize) {
      const width = Math.min(chunkSize, columns - x);
      const depth = Math.min(chunkSize, rows - z);
      const heights: number[] = [];
      for (let j = 0; j <= depth; j++) {
        const offset = (z + j) * stride + x;
        heights.push(...samples.slice(offset, offset + width + 1));
      }
      chunks.push({
        column: x / chunkSize,
        row: z / chunkSize,
        columns: width,
        rows: depth,
        heights,
      });
    }
  }
  return chunks;
}

export function terrainSourceWorld({
  columns,
  rows,
  landscape,
}: Pick<TerrainSource, 'columns' | 'rows' | 'landscape'>): WorldDefinition {
  return {
    version: 2,
    id: 'terrain-source-check',
    grid: { origin: { x: 0, z: 0 }, columns, rows, metresPerCell: 2 },
    terrain: [],
    landscape,
    spawn: { x: 0, z: 0, y: 0 },
    deposits: [],
    blockers: [],
  };
}

export function assertTerrainSource(value: unknown): asserts value is TerrainSource {
  const source = value as Partial<TerrainSource> | null;
  if (
    !source ||
    source.version !== 1 ||
    !source.landscape ||
    typeof source.columns !== 'number' ||
    typeof source.rows !== 'number'
  )
    throw new Error('Expected a version 1 terrain source');
  const world = terrainSourceWorld({
    columns: source.columns,
    rows: source.rows,
    landscape: source.landscape,
  });
  assertWorldDefinition(world);
  const { elevationSpacing, elevation } = source.landscape;
  const patchesAcross = Math.ceil((world.grid.columns * 2) / WORLD_CHUNK_METRES);
  const patchesDown = Math.ceil((world.grid.rows * 2) / WORLD_CHUNK_METRES);
  if (elevationSpacing !== 2 || elevation.length !== patchesAcross * patchesDown)
    throw new Error('Terrain source must cover the whole grid at 2 m spacing');

  const byKey = new Map(elevation.map((patch) => [`${patch.column},${patch.row}`, patch]));
  for (const patch of elevation) {
    const stride = patch.columns + 1;
    const east = byKey.get(`${patch.column + 1},${patch.row}`);
    const north = byKey.get(`${patch.column},${patch.row + 1}`);
    if (east) {
      for (let row = 0; row <= patch.rows; row++) {
        if (patch.heights[row * stride + patch.columns] !== east.heights[row * (east.columns + 1)])
          throw new Error(`Terrain source has an east seam at chunk ${patch.column},${patch.row}`);
      }
    }
    if (north) {
      for (let column = 0; column <= patch.columns; column++) {
        if (patch.heights[patch.rows * stride + column] !== north.heights[column])
          throw new Error(`Terrain source has a north seam at chunk ${patch.column},${patch.row}`);
      }
    }
  }
}

export function landscapeFromSource(source: TerrainSource, grid: GridDefinition): WorldLandscape {
  if (grid.metresPerCell !== 2 || grid.columns !== source.columns || grid.rows !== source.rows)
    throw new Error('Terrain source dimensions must match WorldSettings at 200 cm per cell');
  return source.landscape;
}
