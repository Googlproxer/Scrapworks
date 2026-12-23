import {
  GROUND_WEAR_CELL_METRES,
  GROUND_WEAR_CELLS,
  MAX_GROUND_WEAR,
  type GroundWearChunks,
  type GroundWearUpdate,
} from '@contracts/ground-wear';
import type { WorldDefinition } from '@contracts/world';
import { worldChunkKey } from '@core/world-terrain';

/** One wheel's ground contact during a physics substep, in metres. */
export interface WheelContact {
  readonly x: number;
  readonly z: number;
  /** Ground travel of the contact patch during the substep. */
  readonly dx: number;
  readonly dz: number;
}

/**
 * Wear from one wheel rolling once across a cell. A buggy's front and rear wheels share a lane,
 * so one trip leaves about 24: visible, but faint. A handful of trips wears bare earth.
 */
export const PASS_WEAR = 12;

/** Wear at or above this is an established track that no longer fades by itself. */
export const ESTABLISHED_WEAR = 40;

/** Fresh marks lose one point of wear this often: a single trip fades in about eight minutes. */
export const FADE_INTERVAL_TICKS = 400;

/** Sample spacing along a contact's travel, a fifth of a cell. */
const SAMPLE_METRES = GROUND_WEAR_CELL_METRES / 5;

/** A wheel creeping slower than this leaves no new wear, so a parked buggy does not dig in. */
const MIN_TRAVEL = 0.002;

/**
 * Authoritative ground wear: wheels deposit wear along their swept travel, saturating at the
 * maximum, and light marks fade while established tracks stay. State lives in the world
 * resources, so saves keep it, and only touched chunks are stored.
 */
export class GroundWear {
  private readonly dirty = new Set<string>();

  public constructor(
    private readonly definition: WorldDefinition,
    /** World resources; the wear map is created on first contact so untouched saves stay lean. */
    private readonly resources: { groundWear?: GroundWearChunks },
  ) {}

  private get chunks(): GroundWearChunks {
    return this.resources.groundWear ?? {};
  }

  public deposit(contacts: readonly WheelContact[]): void {
    const { origin } = this.definition.grid;
    for (const contact of contacts) {
      const travel = Math.hypot(contact.dx, contact.dz);
      if (travel < MIN_TRAVEL) continue;
      // Sample the travel finely and share each sample between the four nearest cell centres.
      // The bilinear splat keeps total wear per metre exact and draws curves and diagonals
      // as smooth lanes instead of cell-sized stairs.
      const samples = Math.ceil(travel / SAMPLE_METRES);
      const wear = (PASS_WEAR * travel) / samples / GROUND_WEAR_CELL_METRES;
      for (let n = 0; n < samples; n++) {
        const t = (n + 0.5) / samples - 1;
        const u = (contact.x + contact.dx * t - origin.x) / GROUND_WEAR_CELL_METRES - 0.5,
          v = (contact.z + contact.dz * t - origin.z) / GROUND_WEAR_CELL_METRES - 0.5;
        const column = Math.floor(u),
          row = Math.floor(v);
        const fu = u - column,
          fv = v - row;
        this.add(column, row, wear * (1 - fu) * (1 - fv));
        this.add(column + 1, row, wear * fu * (1 - fv));
        this.add(column, row + 1, wear * (1 - fu) * fv);
        this.add(column + 1, row + 1, wear * fu * fv);
      }
    }
  }

  /** Add wear to one cell of the world-wide wear lattice. */
  private add(column: number, row: number, wear: number): void {
    if (wear < 0.001 || column < 0 || row < 0) return;
    const chunkColumn = Math.floor(column / GROUND_WEAR_CELLS),
      chunkRow = Math.floor(row / GROUND_WEAR_CELLS);
    const key = worldChunkKey({ column: chunkColumn, row: chunkRow });
    const cells = ((this.resources.groundWear ??= {})[key] ??= {});
    const cell = String(
      (row - chunkRow * GROUND_WEAR_CELLS) * GROUND_WEAR_CELLS +
        column -
        chunkColumn * GROUND_WEAR_CELLS,
    );
    const before = cells[cell] ?? 0;
    if (before >= MAX_GROUND_WEAR) return;
    cells[cell] = Math.min(MAX_GROUND_WEAR, Math.round((before + wear) * 1000) / 1000);
    this.dirty.add(key);
  }

  /** Fade light marks on a fixed schedule; empty chunks are released. */
  public step(tick: number): void {
    if (tick % FADE_INTERVAL_TICKS !== 0) return;
    for (const [key, cells] of Object.entries(this.chunks)) {
      let changed = false;
      for (const [cell, wear] of Object.entries(cells)) {
        if (wear >= ESTABLISHED_WEAR) continue;
        changed = true;
        // Judge the rounded result: wear just above one point rounds to nothing as well.
        const faded = Math.round((wear - 1) * 100) / 100;
        if (faded > 0) cells[cell] = faded;
        else delete cells[cell];
      }
      if (!changed) continue;
      this.dirty.add(key);
      if (!Object.keys(cells).length) delete this.chunks[key];
    }
  }

  public publication(full: boolean, consume: boolean): GroundWearUpdate | undefined {
    if (!full && !this.dirty.size) return undefined;
    const keys = full ? Object.keys(this.chunks) : [...this.dirty];
    const chunks = Object.fromEntries(
      keys.map((key) => [key, this.chunks[key] ? { ...this.chunks[key] } : null]),
    );
    if (consume) this.dirty.clear();
    return { full, chunks };
  }
}

/**
 * Validate saved wear before a simulation adopts it. Zero is allowed: earlier versions could round
 * a fading mark down to it, and the next fade removes such a cell.
 */
export function validGroundWear(value: unknown): value is GroundWearChunks {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const chunks = Object.entries(value as Record<string, unknown>);
  if (chunks.length > 65536) return false;
  return chunks.every(
    ([key, cells]) =>
      /^\d+,\d+$/.test(key) &&
      !!cells &&
      typeof cells === 'object' &&
      !Array.isArray(cells) &&
      Object.entries(cells as Record<string, unknown>).every(
        ([cell, wear]) =>
          /^\d+$/.test(cell) &&
          Number(cell) < GROUND_WEAR_CELLS * GROUND_WEAR_CELLS &&
          typeof wear === 'number' &&
          Number.isFinite(wear) &&
          wear >= 0 &&
          wear <= MAX_GROUND_WEAR,
      ),
  );
}
