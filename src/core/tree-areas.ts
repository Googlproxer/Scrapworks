import type { TreeAreaSource, TreeCorridor } from '../contracts/world.ts';

export type { TreeAreaSource } from '../contracts/world.ts';

/** Side of one painted tile. Terrain Lab paints on the 2 m terrain grid, from the world origin. */
export const TREE_AREA_METRES = 2;

const areaCodes = { f: 'forest', m: 'meadow', p: 'path' } as const;

export type TreeArea = (typeof areaCodes)[keyof typeof areaCodes];

/** Corridors saved on the Editor settings node: world-space `[x, z]` polylines in centimetres. */
export function treeCorridors(value: unknown): TreeCorridor[] {
  if (!Array.isArray(value)) throw new Error('Expected tree corridor polylines');
  return value.map((line: unknown) => {
    if (!Array.isArray(line) || line.length < 2) throw new Error('Invalid tree corridor');
    return line.map((pair: unknown) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite))
        throw new Error('Expected a tree corridor point in centimetres');
      return { x: pair[0] / 100, z: pair[1] / 100 };
    });
  });
}

/** Painted areas on a world. Unpainted ground and positions outside the map have no area. */
export interface TreeAreaMap {
  at(x: number, z: number): TreeArea | undefined;
}

function* tileRuns(runs: string): IterableIterator<{ length: number; code: string }> {
  for (const [, length, code] of runs.matchAll(/(\d+)([nfmp])/g))
    yield { length: Number(length), code };
}

export function assertTreeAreas(
  value: unknown,
  columns: number,
  rows: number,
): asserts value is TreeAreaSource {
  const source = value as Partial<TreeAreaSource> | null;
  if (typeof source?.runs !== 'string' || !/^(?:[1-9]\d{0,6}[nfmp])+$/.test(source.runs))
    throw new Error('Tree areas need runs of painted tiles');
  let tiles = 0;
  for (const { length } of tileRuns(source.runs)) tiles += length;
  if (source.columns !== columns || source.rows !== rows || tiles !== columns * rows)
    throw new Error(`Tree areas must cover the ${columns} × ${rows} tile terrain`);
}

export function hasTreeAreas({ runs }: TreeAreaSource): boolean {
  return /[fmp]/.test(runs);
}

export function treeAreaMap(
  source: TreeAreaSource,
  origin: { readonly x: number; readonly z: number },
): TreeAreaMap {
  const { columns, rows } = source;
  const tiles = new Uint8Array(columns * rows);
  let start = 0;
  for (const { length, code } of tileRuns(source.runs)) {
    tiles.fill(code.charCodeAt(0), start, start + length);
    start += length;
  }
  return {
    at(x, z) {
      const column = Math.floor((x - origin.x) / TREE_AREA_METRES);
      const row = Math.floor((z - origin.z) / TREE_AREA_METRES);
      if (column < 0 || row < 0 || column >= columns || row >= rows) return undefined;
      const code = String.fromCharCode(tiles[row * columns + column]);
      return areaCodes[code as keyof typeof areaCodes];
    },
  };
}
