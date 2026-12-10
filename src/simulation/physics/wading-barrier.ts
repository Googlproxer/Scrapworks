import type { WorldDefinition } from '@contracts/world';
import { MAX_WADING_DEPTH, waterSurfaceAtTile, type chunkSurface } from '@core/world-terrain';

/** Intersect the worker's own terrain triangles with the maximum wading depth. */
export function wadingBarrier(
  definition: WorldDefinition,
  ground: NonNullable<ReturnType<typeof chunkSurface>>,
) {
  const vertices: number[] = [];
  const faces: number[] = [];
  if (!definition.landscape?.water.some((source) => source.terrainShore)) return undefined;
  const { origin, metresPerCell } = definition.grid;
  const { positions, indices } = ground;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3;
    const x = ground.x + (positions[a] + positions[b] + positions[c]) / 3;
    const z = ground.z + (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
    const source = waterSurfaceAtTile(definition, {
      column: Math.floor((x - origin.x) / metresPerCell),
      row: Math.floor((z - origin.z) / metresPerCell),
    })?.source;
    if (!source?.terrainShore) continue;
    const limit = source.elevation - MAX_WADING_DEPTH;
    const contour: { x: number; z: number }[] = [];
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const low = positions[from + 1],
        high = positions[to + 1];
      if (low < limit === high < limit) continue;
      const t = (limit - low) / (high - low);
      contour.push({
        x: positions[from] + (positions[to] - positions[from]) * t,
        z: positions[from + 2] + (positions[to + 2] - positions[from + 2]) * t,
      });
    }
    if (
      contour.length !== 2 ||
      Math.hypot(contour[0].x - contour[1].x, contour[0].z - contour[1].z) < 1e-5
    )
      continue;
    const [start, end] = contour;
    const bottom = limit - 0.1,
      top = source.elevation + 1.5;
    const first = vertices.length / 3;
    vertices.push(
      start.x,
      bottom,
      start.z,
      end.x,
      bottom,
      end.z,
      end.x,
      top,
      end.z,
      start.x,
      top,
      start.z,
    );
    faces.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return faces.length
    ? { positions: new Float32Array(vertices), indices: new Uint32Array(faces) }
    : undefined;
}
