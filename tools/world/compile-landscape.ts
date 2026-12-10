import type {
  AuthoredWater,
  ElevationChunk,
  GridDefinition,
  WorldLandscape,
} from '../../src/contracts/world.ts';
import { WORLD_CHUNK_METRES } from '../../src/core/world-terrain.ts';

export interface TerrainBrush {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly radius: readonly [number, number];
  readonly kind: 'TerrainRelief' | 'TerrainPad';
}

export interface LakeOutline {
  readonly id: string;
  readonly elevation: number;
  readonly depth?: number;
  readonly points: readonly (readonly [number, number])[];
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const SHORE_GRADE = 0.12;
const BANK_WIDTH = 4;

function inside(points: LakeOutline['points'], x: number, z: number): boolean {
  let contained = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[j],
      [bx, bz] = points[i];
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az)) contained = !contained;
  }
  return contained;
}

function compileWater(grid: GridDefinition, lake: LakeOutline): AuthoredWater {
  const { origin, columns, rows, metresPerCell: spacing } = grid;
  const runs: { column: number; row: number; length: number }[] = [];
  const xs = lake.points.map(([x]) => (x - origin.x) / spacing);
  const zs = lake.points.map(([, z]) => (z - origin.z) / spacing);
  const minColumn = Math.floor(Math.min(...xs)),
    maxColumn = Math.ceil(Math.max(...xs));
  const minRow = Math.floor(Math.min(...zs)),
    maxRow = Math.ceil(Math.max(...zs));
  if (minColumn < 0 || maxColumn > columns || minRow < 0 || maxRow > rows)
    throw new Error(`Water outline ${lake.id} leaves the map`);
  for (let row = minRow; row < maxRow; row++) {
    let start: number | undefined;
    for (let column = minColumn; column <= maxColumn; column++) {
      if (
        column < maxColumn &&
        inside(lake.points, origin.x + (column + 0.5) * spacing, origin.z + (row + 0.5) * spacing)
      ) {
        start ??= column;
      } else if (start !== undefined) {
        runs.push({ column: start, row, length: column - start });
        start = undefined;
      }
    }
  }
  return {
    id: lake.id,
    elevation: lake.elevation,
    runs,
    ...(lake.depth === undefined ? {} : { terrainShore: true as const }),
  };
}

/** Round the authored turns locally, keeping long banks and narrow inlets in place. */
function roundedShore(points: LakeOutline['points']): LakeOutline['points'] {
  return points.flatMap(([x, z], i) => {
    const [px, pz] = points[(i + points.length - 1) % points.length];
    const [nx, nz] = points[(i + 1) % points.length];
    const before = Math.min(0.25, 2 / Math.hypot(px - x, pz - z));
    const after = Math.min(0.25, 2 / Math.hypot(nx - x, nz - z));
    return [0, 0.25, 0.5, 0.75, 1].map(
      (t) =>
        [
          x + (px - x) * before * (1 - t) ** 2 + (nx - x) * after * t ** 2,
          z + (pz - z) * before * (1 - t) ** 2 + (nz - z) * after * t ** 2,
        ] as const,
    );
  });
}

function distanceToOutline(points: LakeOutline['points'], x: number, z: number): number {
  let nearest = Infinity;
  for (let i = 0; i < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[(i + 1) % points.length];
    const dx = bx - ax,
      dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared
      ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared))
      : 0;
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return nearest;
}

/** Bakes saved Editor controls. The game receives only the sampled, immutable geometry. */
export function compileLandscape(
  grid: GridDefinition,
  defaultElevation: number,
  brushes: readonly TerrainBrush[],
  lakes: readonly LakeOutline[],
  elevationSpacing = 2,
): WorldLandscape {
  const { origin, columns, rows, metresPerCell: spacing } = grid;
  const patchSize = WORLD_CHUNK_METRES / elevationSpacing;
  const across = (columns * spacing) / elevationSpacing,
    down = (rows * spacing) / elevationSpacing;
  if (
    spacing !== 2 ||
    ![1, 2, 4].includes(elevationSpacing) ||
    !Number.isInteger(across) ||
    !Number.isInteger(down) ||
    !Number.isFinite(defaultElevation) ||
    defaultElevation < 0 ||
    defaultElevation > 80
  )
    throw new Error('Landscape spacing and base elevation must agree with the world bounds');
  const ordered = [...brushes].sort(
    (a, b) => Number(a.kind === 'TerrainPad') - Number(b.kind === 'TerrainPad'),
  );
  const water = lakes.map((lake) => compileWater(grid, lake));
  const basins = lakes.flatMap((lake) => {
    if (lake.depth === undefined) return [];
    if (
      !Number.isFinite(lake.depth) ||
      lake.depth <= 0 ||
      lake.depth > lake.elevation ||
      elevationSpacing > spacing
    )
      throw new Error(`Invalid basin depth or elevation spacing for ${lake.id}`);
    const points = roundedShore(lake.points);
    const xs = points.map(([x]) => x);
    const zs = points.map(([, z]) => z);
    return [
      {
        ...lake,
        points,
        depth: lake.depth,
        left: Math.min(...xs) - BANK_WIDTH,
        right: Math.max(...xs) + BANK_WIDTH,
        bottom: Math.min(...zs) - BANK_WIDTH,
        top: Math.max(...zs) + BANK_WIDTH,
      },
    ];
  });

  const height = (localX: number, localZ: number) => {
    const x = origin.x + localX,
      z = origin.z + localZ;
    let result = defaultElevation;
    for (const brush of ordered) {
      const dx = (x - brush.x) / brush.radius[0],
        dz = (z - brush.z) / brush.radius[1];
      const distance =
        brush.kind === 'TerrainPad' ? Math.max(Math.abs(dx), Math.abs(dz)) : Math.hypot(dx, dz);
      if (distance >= 1) continue;
      result +=
        brush.kind === 'TerrainPad'
          ? (brush.y - result) * smooth(Math.min(1, (1 - distance) * 4))
          : brush.y * smooth(1 - distance);
    }
    for (const basin of basins) {
      if (x < basin.left || x > basin.right || z < basin.bottom || z > basin.top) continue;
      const distance = distanceToOutline(basin.points, x, z);
      if (inside(basin.points, x, z)) {
        const depth = basin.depth * smooth(Math.min(1, distance / 12));
        result = basin.elevation - Math.min(basin.depth, Math.max(distance * SHORE_GRADE, depth));
        break;
      }
      if (distance < BANK_WIDTH) {
        const dryHeight = Math.max(result, basin.elevation);
        const slope = Math.min(dryHeight, basin.elevation + distance * SHORE_GRADE);
        result = slope + (dryHeight - slope) * smooth(distance / BANK_WIDTH);
      }
    }
    return Math.round(result * 100) / 100;
  };

  const elevation: ElevationChunk[] = [];
  const affected = new Map<string, { column: number; row: number }>();
  const markChunks = (left: number, bottom: number, right: number, top: number) => {
    const startColumn = Math.floor(left / WORLD_CHUNK_METRES);
    const startRow = Math.floor(bottom / WORLD_CHUNK_METRES);
    const endColumn = Math.floor(right / WORLD_CHUNK_METRES);
    const endRow = Math.floor(top / WORLD_CHUNK_METRES);
    for (let row = Math.max(0, startRow); row <= endRow && row * patchSize < down; row++)
      for (
        let column = Math.max(0, startColumn);
        column <= endColumn && column * patchSize < across;
        column++
      )
        affected.set(`${column},${row}`, { column, row });
  };
  for (const { x, z, radius } of brushes)
    markChunks(
      x - radius[0] - origin.x,
      z - radius[1] - origin.z,
      x + radius[0] - origin.x,
      z + radius[1] - origin.z,
    );
  for (const { left, bottom, right, top } of basins)
    markChunks(left - origin.x, bottom - origin.z, right - origin.x, top - origin.z);
  for (const patch of [...affected.values()].sort((a, b) => a.row - b.row || a.column - b.column)) {
    const column = patch.column * patchSize,
      row = patch.row * patchSize;
    const width = Math.min(patchSize, across - column),
      depth = Math.min(patchSize, down - row);
    const heights: number[] = [];
    for (let j = 0; j <= depth; j++)
      for (let i = 0; i <= width; i++)
        heights.push(height((column + i) * elevationSpacing, (row + j) * elevationSpacing));
    if (heights.some((h) => h !== defaultElevation))
      elevation.push({ ...patch, columns: width, rows: depth, heights });
  }
  return { elevationSpacing, defaultElevation, elevation, water };
}
