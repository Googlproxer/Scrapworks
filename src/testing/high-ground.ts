import type { ElevationChunk } from '@contracts/world';

/** Flat 64 m patches of a 2 m terrain, raised to one height above the land around them. */
export const raisedPatches = (
  height: number,
  patches: readonly (readonly [column: number, row: number])[],
): ElevationChunk[] =>
  patches.map(([column, row]) => ({
    column,
    row,
    columns: 32,
    rows: 32,
    heights: Array.from({ length: 33 * 33 }, () => height),
  }));
