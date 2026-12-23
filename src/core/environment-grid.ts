import type { GridCell, WorldDefinition } from '../contracts/world.ts';
import { waterAtTile, worldChunkKey, WORLD_CHUNK_METRES } from './world-terrain';

export const ENVIRONMENT_SAMPLE_METRES = 4;

const SAMPLES_PER_CHUNK = WORLD_CHUNK_METRES / ENVIRONMENT_SAMPLE_METRES;

export const ENVIRONMENT_CHUNK_SAMPLES = SAMPLES_PER_CHUNK ** 2;

export const UNIFORM_LAND_SLOT = '*';

export function environmentCell(definition: WorldDefinition, x: number, z: number): GridCell {
  return {
    column: Math.floor((x - definition.grid.origin.x) / ENVIRONMENT_SAMPLE_METRES),
    row: Math.floor((z - definition.grid.origin.z) / ENVIRONMENT_SAMPLE_METRES),
  };
}

export function environmentAddress({ column, row }: GridCell, source?: string) {
  const chunkColumn = Math.floor(column / SAMPLES_PER_CHUNK);
  const chunkRow = Math.floor(row / SAMPLES_PER_CHUNK);
  const local =
    (row - chunkRow * SAMPLES_PER_CHUNK) * SAMPLES_PER_CHUNK +
    column -
    chunkColumn * SAMPLES_PER_CHUNK;
  return {
    chunk: worldChunkKey({ column: chunkColumn, row: chunkRow }),
    slot: source ? `${local}/${source}` : `${local}`,
  };
}

/** Health from 0 to 100 of one land or water sample. Samples without a record are barren. */
export function sampleHealth(
  chunks: Readonly<Record<string, Readonly<Record<string, number>> | null>>,
  cell: GridCell,
  source?: string,
): number {
  const { chunk, slot } = environmentAddress(cell, source);
  const samples = chunks[chunk];
  return samples?.[slot] ?? (source ? 0 : (samples?.[UNIFORM_LAND_SLOT] ?? 0));
}

export function environmentCellFromAddress(chunk: string, slot: string) {
  const [column, row] = chunk.split(',').map(Number);
  const split = slot.indexOf('/');
  const local = Number(split === -1 ? slot : slot.slice(0, split));
  return {
    cell: {
      column: column * SAMPLES_PER_CHUNK + (local % SAMPLES_PER_CHUNK),
      row: row * SAMPLES_PER_CHUNK + Math.floor(local / SAMPLES_PER_CHUNK),
    },
    source: split === -1 ? undefined : slot.slice(split + 1),
  };
}

/** Land and every water body retain independent areas in mixed shoreline samples. */
export function environmentAreas(definition: WorldDefinition, { column, row }: GridCell) {
  const { columns, rows, metresPerCell } = definition.grid;
  const ratio = ENVIRONMENT_SAMPLE_METRES / metresPerCell;
  const areas = new Map<string | undefined, number>();
  if (column < 0 || row < 0) return areas;
  for (let j = row * ratio; j < Math.min(rows, (row + 1) * ratio); j++) {
    for (let i = column * ratio; i < Math.min(columns, (column + 1) * ratio); i++) {
      const source = waterAtTile(definition, { column: i, row: j })?.id;
      areas.set(source, (areas.get(source) ?? 0) + metresPerCell ** 2);
    }
  }
  return areas;
}
