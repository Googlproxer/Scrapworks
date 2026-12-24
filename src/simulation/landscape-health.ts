import type {
  EnvironmentalWork,
  LandscapeHealthChunks,
  LandscapeHealthUpdate,
  WaterSource,
} from '@contracts/environment';
import type { GridCell, WorldDefinition, WorldPosition } from '@contracts/world';
import { ENVIRONMENT_SETTINGS as settings, GREENHOUSES, isGreenhouse } from '@content/environment';
import { NaturalRecovery, sampleKey } from './natural-recovery';
import {
  ENVIRONMENT_SAMPLE_METRES as spacing,
  ENVIRONMENT_CHUNK_SAMPLES,
  UNIFORM_LAND_SLOT,
  environmentAddress,
  environmentAreas,
  environmentCell,
  environmentCellFromAddress,
} from '@core/environment-grid';

const epsilon = 1e-9;
const saturation = 100 - epsilon;
const precision = 1_000_000;

interface Sample {
  readonly chunk: string;
  readonly slot: string;
  readonly source?: string;
  readonly area: number;
}

interface Candidate extends Sample {
  readonly distance: number;
}

interface Coverage {
  readonly samples: readonly Candidate[];
  readonly chunks: readonly string[];
  stamps: readonly number[];
  available: boolean;
}

function range(kind: string): number {
  if (isGreenhouse(kind)) return GREENHOUSES[kind].reach;
  return kind === 'air-scrubber' ? settings.scrubberReach : 0;
}

/** Simulation-owned storage. All iteration is over actual water or changed/affected samples. */
export class LandscapeHealth {
  public readonly recovery: NaturalRecovery;
  private readonly sourceSamples = new Map<string, Sample[]>();
  private readonly sourceTotals = new Map<string, number>();
  private readonly sourceAreas = new Map<string, number>();
  private readonly dirty = new Set<string>();
  private readonly revisions = new Map<string, number>();
  private readonly coverage = new Map<string, Coverage>();
  private total = 0;
  private restored = 0;
  private readonly totalArea: number;
  private waterArea = 0;

  public constructor(
    private readonly definition: WorldDefinition,
    private readonly chunks: LandscapeHealthChunks,
    sources: readonly WaterSource[],
    suppressed: Record<string, true> = {},
    /** Manhattan metres over which a polluting source spreads its emissions. */
    private readonly pollutionRadius = 6,
  ) {
    const { columns, rows, metresPerCell } = definition.grid;
    this.totalArea = columns * rows * metresPerCell ** 2;
    for (const source of sources) {
      const cells = new Map<string, GridCell>();
      for (const index of source.cells) {
        const cell = {
          column: Math.floor(((index % columns) * metresPerCell) / spacing),
          row: Math.floor((Math.floor(index / columns) * metresPerCell) / spacing),
        };
        cells.set(`${cell.column},${cell.row}`, cell);
      }
      const samples = [...cells.values()].map((cell) => ({
        ...environmentAddress(cell, source.id),
        source: source.id,
        area: environmentAreas(definition, cell).get(source.id)!,
      }));
      const area = source.cells.length * metresPerCell ** 2;
      this.sourceSamples.set(source.id, samples);
      this.sourceAreas.set(source.id, area);
      this.waterArea += area;
    }
    for (const [chunk, samples] of Object.entries(chunks))
      for (const [slot, health] of Object.entries(samples)) {
        if (slot === UNIFORM_LAND_SLOT) {
          this.account({ chunk, slot, area: ENVIRONMENT_CHUNK_SAMPLES * spacing ** 2 }, 0, health);
          continue;
        }
        const { cell, source } = environmentCellFromAddress(chunk, slot);
        const area = environmentAreas(definition, cell).get(source)!;
        this.account({ chunk, slot, area, source }, 0, health);
      }
    this.recovery = new NaturalRecovery(
      definition,
      chunks,
      suppressed,
      (address) => this.health(address),
      (id) => this.quality(id),
    );
  }

  private health(sample: Pick<Sample, 'chunk' | 'slot' | 'source'>): number {
    const chunk = this.chunks[sample.chunk];
    return chunk?.[sample.slot] ?? (!sample.source ? (chunk?.[UNIFORM_LAND_SLOT] ?? 0) : 0);
  }

  private account(sample: Sample, before: number, after: number): void {
    const delta = (Math.round(after * precision) - Math.round(before * precision)) * sample.area;
    this.total += delta;
    this.restored += (Number(after >= saturation) - Number(before >= saturation)) * sample.area;
    if (sample.source)
      this.sourceTotals.set(sample.source, (this.sourceTotals.get(sample.source) ?? 0) + delta);
  }

  private set(sample: Sample, value: number): void {
    const before = this.health(sample);
    const after = Math.round(value * precision) / precision;
    if (before === after) return;
    this.account(sample, before, after);
    this.dirty.add(sample.chunk);
    this.revisions.set(sample.chunk, (this.revisions.get(sample.chunk) ?? 0) + 1);
    if (this.chunks[sample.chunk]?.[UNIFORM_LAND_SLOT] === 100)
      this.chunks[sample.chunk] = Object.fromEntries(
        Array.from({ length: ENVIRONMENT_CHUNK_SAMPLES }, (_, slot) => [slot, 100]),
      );
    if (after) {
      const chunk = (this.chunks[sample.chunk] ??= {});
      chunk[sample.slot] = after;
      if (
        after === 100 &&
        Object.keys(chunk).length === ENVIRONMENT_CHUNK_SAMPLES &&
        Object.entries(chunk).every(
          ([slot, health]) =>
            !slot.includes('/') &&
            health === 100 &&
            environmentAreas(
              this.definition,
              environmentCellFromAddress(sample.chunk, slot).cell,
            ).get(undefined) ===
              spacing ** 2,
        )
      )
        this.chunks[sample.chunk] = { [UNIFORM_LAND_SLOT]: 100 };
    } else {
      const chunk = this.chunks[sample.chunk];
      delete chunk[sample.slot];
      if (!Object.keys(chunk).length) delete this.chunks[sample.chunk];
    }
    if (!sample.source) this.recovery.changed(sample, before, after);
  }

  private candidates(position: WorldPosition, radius: number, polluting: boolean): Candidate[] {
    const start = environmentCell(this.definition, position.x - radius, position.z - radius);
    const end = environmentCell(this.definition, position.x + radius, position.z + radius);
    const { grid } = this.definition;
    const width = grid.columns * grid.metresPerCell,
      depth = grid.rows * grid.metresPerCell;
    const result: Candidate[] = [];
    for (let row = Math.max(0, start.row); row <= end.row && row * spacing < depth; row++) {
      for (
        let column = Math.max(0, start.column);
        column <= end.column && column * spacing < width;
        column++
      ) {
        const x = grid.origin.x + (column * spacing + Math.min(width, (column + 1) * spacing)) / 2;
        const z = grid.origin.z + (row * spacing + Math.min(depth, (row + 1) * spacing)) / 2;
        const dx = Math.abs(position.x - x),
          dz = Math.abs(position.z - z);
        const distance = polluting ? dx + dz : dx * dx + dz * dz;
        if (distance > (polluting ? radius : radius ** 2)) continue;
        const cell = { column, row };
        for (const [source, area] of environmentAreas(this.definition, cell)) {
          if (!polluting && source) continue;
          result.push({ ...environmentAddress(cell, source), source, area, distance });
        }
      }
    }
    return result.sort((a, b) => a.distance - b.distance);
  }

  public hasRoom(
    id: string,
    position: WorldPosition,
    kind: string,
    pollution: () => readonly WorldPosition[],
  ): boolean {
    let coverage = this.coverage.get(id);
    if (!coverage) {
      const samples = this.candidates(position, range(kind), false);
      coverage = {
        samples,
        chunks: [...new Set(samples.map((sample) => sample.chunk))],
        stamps: [],
        available: false,
      };
      this.coverage.set(id, coverage);
    }
    const stamps = coverage.chunks.map((chunk) => this.revisions.get(chunk) ?? 0);
    if (stamps.some((stamp, i) => stamp !== coverage!.stamps[i])) {
      coverage.stamps = stamps;
      coverage.available = coverage.samples.some((sample) => this.health(sample) < saturation);
    }
    if (coverage.available) return true;
    for (const source of pollution()) {
      if (
        Math.hypot(source.x - position.x, source.z - position.z) >
        range(kind) + this.pollutionRadius
      )
        continue;
      if (
        this.candidates(source, this.pollutionRadius, true).some(
          (sample) =>
            !sample.source &&
            coverage.samples.some(
              (covered) => covered.chunk === sample.chunk && covered.slot === sample.slot,
            ),
        )
      )
        return true;
    }
    return false;
  }

  public detach(id: string): void {
    this.coverage.delete(id);
  }

  /** Area-weighted land health of the samples whose centres lie within `radius` metres. */
  public landHealthAround(position: WorldPosition, radius: number): number {
    let weighted = 0,
      area = 0;
    for (const sample of this.candidates(position, radius, false)) {
      weighted += this.health(sample) * sample.area;
      area += sample.area;
    }
    return area ? weighted / area : 0;
  }

  public quality(id: string): number {
    const quality = (this.sourceTotals.get(id) ?? 0) / (this.sourceAreas.get(id)! * precision);
    return quality >= saturation ? 100 : Math.max(0, quality);
  }

  public *plan(
    influences: readonly EnvironmentalWork[],
    returns: Readonly<Record<string, number>>,
    recovery = false,
    trackEmissions = true,
  ): Generator<void, void> {
    const emissions: string[] = [];
    const changes = new Map<string, { sample: Sample; negative: number; added: number }>();

    const sampleState = (sample: Sample) => {
      const key = sampleKey(sample);
      const existing = changes.get(key);
      if (existing) return existing;
      const state = { sample, negative: 0, added: 0 };
      changes.set(key, state);
      return state;
    };

    for (const influence of influences) {
      yield;
      if (influence.negative <= epsilon) continue;
      const affected = this.candidates(influence.position, this.pollutionRadius, true);
      const area = affected.reduce((sum, sample) => sum + sample.area, 0);
      for (const sample of affected) {
        yield;
        sampleState(sample).negative += (influence.negative * sample.area) / area;
        if (!sample.source && !recovery && trackEmissions) emissions.push(sampleKey(sample));
      }
    }
    for (const [id, work] of Object.entries(returns)) {
      const area = this.sourceAreas.get(id)!;
      for (const sample of this.sourceSamples.get(id) ?? []) {
        yield;
        const state = sampleState(sample);
        state.added += Math.min(
          (work * sample.area) / area,
          (100 - this.health(sample)) * sample.area + state.negative,
        );
      }
    }

    const need = (state: ReturnType<typeof sampleState>) =>
      (100 - this.health(state.sample)) * state.sample.area + state.negative - state.added;

    const donors: { remaining: number; candidates: Candidate[] }[] = [];
    for (const source of influences) {
      yield;
      if (source.positive > epsilon)
        donors.push({
          remaining: source.positive,
          candidates: [
            ...(this.coverage.get(source.id)?.samples ??
              this.candidates(source.position, range(source.kind), false)),
          ],
        });
    }
    while (donors.length) {
      const offers = new Map<
        ReturnType<typeof sampleState>,
        { donor: (typeof donors)[number]; limit: number }[]
      >();
      for (const donor of donors) {
        yield;
        if (donor.remaining <= epsilon) continue;
        let nearest = Infinity;
        const ring = [];
        for (const sample of donor.candidates) {
          yield;
          if (sample.distance > nearest + epsilon) break;
          const state = sampleState(sample);
          if (need(state) <= epsilon) continue;
          nearest = sample.distance;
          ring.push(state);
        }
        for (const target of ring) {
          const group = offers.get(target) ?? [];
          group.push({ donor, limit: donor.remaining / ring.length });
          offers.set(target, group);
        }
      }
      if (!offers.size) break;
      let applied = false;
      for (const [target, group] of offers) {
        yield;
        let eligible = group.filter(({ limit }) => limit > epsilon);
        while (eligible.length && need(target) > epsilon) {
          const share = need(target) / eligible.length;
          for (const offer of eligible) {
            yield;
            const work = Math.min(share, offer.limit, offer.donor.remaining, need(target));
            applied ||= work > epsilon;
            offer.limit -= work;
            offer.donor.remaining -= work;
            target.added += work;
          }
          eligible = eligible.filter(
            ({ limit, donor }) => limit > epsilon && donor.remaining > epsilon,
          );
        }
      }
      if (!applied) break;
    }
    // No health has changed yet. Resolve direct offers first, using only the remaining
    // space below the passive ceiling. Emissions count even when fully counteracted.
    if (recovery) {
      for (const land of this.recovery.targets) {
        yield;
        const state = sampleState(land);
        if (state.negative > 0) continue;
        const room = (settings.passiveCeiling - this.health(land)) * land.area - state.added;
        if (room > 0) state.added += Math.min(room, this.recovery.increment(land) * land.area);
      }
    }
    const updates: { sample: Sample; value: number }[] = [];
    for (const { sample, negative, added } of changes.values()) {
      yield;
      if (added !== negative)
        updates.push({
          sample,
          value: Math.max(0, Math.min(100, this.health(sample) + (added - negative) / sample.area)),
        });
    }
    // Phase-start health remains readable until the entire set of signed effects is ready.
    for (const { sample, value } of updates) this.set(sample, value);
    this.recovery.commit(emissions, recovery);
  }

  public publication(full: boolean, consume: boolean): LandscapeHealthUpdate {
    const chunks = Object.fromEntries(
      Array.from(full ? Object.keys(this.chunks) : this.dirty, (key) => [
        key,
        this.chunks[key] ? { ...this.chunks[key] } : null,
      ]),
    );
    if (consume) this.dirty.clear();
    return {
      full,
      chunks,
      landArea: this.totalArea - this.waterArea,
      waterArea: this.waterArea,
      restoredArea: this.restored,
    };
  }

  public get average(): number {
    return Math.max(0, Math.min(100, this.total / (this.totalArea * precision)));
  }
}
