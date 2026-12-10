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
  readonly points: readonly (readonly [number, number])[];
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function inside(points: LakeOutline['points'], x: number, z: number): boolean {
  let contained = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[j],
      [bx, bz] = points[i];
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az)) contained = !contained;
  }
  return contained;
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

  const height = (x: number, z: number) => {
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
    return Math.round(result * 100) / 100;
  };

  const elevation: ElevationChunk[] = [];
  const affected = new Map<string, { column: number; row: number }>();
  for (const brush of brushes) {
    const startColumn = Math.floor((brush.x - brush.radius[0] - origin.x) / WORLD_CHUNK_METRES);
    const startRow = Math.floor((brush.z - brush.radius[1] - origin.z) / WORLD_CHUNK_METRES);
    const endColumn = Math.floor((brush.x + brush.radius[0] - origin.x) / WORLD_CHUNK_METRES);
    const endRow = Math.floor((brush.z + brush.radius[1] - origin.z) / WORLD_CHUNK_METRES);
    for (let row = Math.max(0, startRow); row <= endRow && row * patchSize < down; row++)
      for (
        let column = Math.max(0, startColumn);
        column <= endColumn && column * patchSize < across;
        column++
      )
        affected.set(`${column},${row}`, { column, row });
  }
  for (const patch of [...affected.values()].sort((a, b) => a.row - b.row || a.column - b.column)) {
    const column = patch.column * patchSize,
      row = patch.row * patchSize;
    const width = Math.min(patchSize, across - column),
      depth = Math.min(patchSize, down - row);
    const heights: number[] = [];
    for (let j = 0; j <= depth; j++)
      for (let i = 0; i <= width; i++)
        heights.push(
          height(
            origin.x + (column + i) * elevationSpacing,
            origin.z + (row + j) * elevationSpacing,
          ),
        );
    if (heights.some((h) => h !== defaultElevation))
      elevation.push({ ...patch, columns: width, rows: depth, heights });
  }
  const water = lakes.map((lake): AuthoredWater => {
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
    return { id: lake.id, elevation: lake.elevation, runs };
  });
  return { elevationSpacing, defaultElevation, elevation, water };
}
