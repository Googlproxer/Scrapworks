/**
 * Visible surface wear left by vehicle wheels, in a sparse raster finer than the terrain lattice.
 * Keys follow the 64 m world chunks; each chunk holds 128 × 128 cells of 0.5 m, addressed by
 * `row * 128 + column`. Absent cells carry no wear. Values run from 0 to {@link MAX_GROUND_WEAR}.
 */
export type GroundWearChunks = Record<string, Record<string, number>>;

export const GROUND_WEAR_CELL_METRES = 0.5;

/** Cells along one side of a 64 m world chunk. */
export const GROUND_WEAR_CELLS = 128;

/** Fully worn ground: the track's colour saturates here. */
export const MAX_GROUND_WEAR = 100;

/** Dirty chunks since the last publication; null removes a chunk that has faded away. */
export interface GroundWearUpdate {
  readonly full: boolean;
  readonly chunks: Readonly<Record<string, Readonly<Record<string, number>> | null>>;
}
