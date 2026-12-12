import { ENVIRONMENT_SETTINGS as settings } from '@content/environment';
import type { LandscapeHealthChunks, LocalEcology } from '@contracts/environment';
import type { GridCell, WorldDefinition, WorldPosition } from '@contracts/world';
import {
  ENVIRONMENT_CHUNK_SAMPLES,
  UNIFORM_LAND_SLOT,
  environmentAddress,
  environmentCell,
  environmentCellFromAddress,
} from '@core/environment-grid';
import { landSample, type LandSample } from '@core/land-ecology';
import { worldToCell } from '@core/world-grid';
import { terrainWaterAt, waterAtTile } from '@core/world-terrain';

interface Address {
  readonly chunk: string;
  readonly slot: string;
}

export const sampleKey = ({ chunk, slot }: Address) => `${chunk}:${slot}`;

/** Only under-cap land with at least one donor remains awake. Health owns all durable progress. */
export class NaturalRecovery {
  private readonly frontier = new Map<string, LandSample>();
  private ordered?: readonly LandSample[];

  public constructor(
    private readonly world: WorldDefinition,
    chunks: LandscapeHealthChunks,
    private readonly suppressed: Record<string, true>,
    private readonly health: (address: Address) => number,
    private readonly quality: (id: string) => number,
  ) {
    for (const [chunk, values] of Object.entries(chunks)) {
      if (values[UNIFORM_LAND_SLOT]) {
        const width = Math.sqrt(ENVIRONMENT_CHUNK_SAMPLES);
        for (let i = 0; i < width; i++) {
          for (const index of [
            i,
            ENVIRONMENT_CHUNK_SAMPLES - width + i,
            i * width,
            (i + 1) * width - 1,
          ])
            this.refreshNeighbours({ chunk, slot: String(index) });
        }
      } else {
        for (const [slot, value] of Object.entries(values))
          if (!slot.includes('/') && value >= settings.seedHealth)
            this.refreshNeighbours({ chunk, slot });
      }
    }
  }

  private refreshNeighbours({ chunk, slot }: Address): void {
    const sample = landSample(this.world, environmentCellFromAddress(chunk, slot).cell);
    for (const cell of sample?.neighbours ?? []) this.refresh(cell);
  }

  private refresh(cell: GridCell): void {
    const land = landSample(this.world, cell);
    if (!land) return;
    const key = sampleKey(land);
    const eligible =
      this.health(land) < settings.passiveCeiling &&
      land.neighbours.some((n) => this.health(environmentAddress(n)) >= settings.seedHealth);
    if (eligible === this.frontier.has(key)) return;
    if (eligible) this.frontier.set(key, land);
    else this.frontier.delete(key);
    this.ordered = undefined;
  }

  public changed(address: Address, before: number, after: number): void {
    const wasDonor = before >= settings.seedHealth;
    const hadRoom = before < settings.passiveCeiling;
    if (wasDonor !== after >= settings.seedHealth) this.refreshNeighbours(address);
    if (hadRoom !== after < settings.passiveCeiling)
      this.refresh(environmentCellFromAddress(address.chunk, address.slot).cell);
  }

  private rate(land: LandSample): number {
    if (land.habitat === 'highland') return settings.rockyRecovery;
    if (land.habitat === 'valley') return settings.valleyRecovery;
    let length = 0,
      weighted = 0;
    for (const [id, metres] of land.banks) {
      length += metres;
      weighted += metres * this.quality(id);
    }
    return (
      settings.shorelineRecoveryMin +
      ((settings.shorelineRecoveryMax - settings.shorelineRecoveryMin) * weighted) / (100 * length)
    );
  }

  public get active(): boolean {
    return this.frontier.size > 0 || Object.keys(this.suppressed).length > 0;
  }

  public get targets(): readonly LandSample[] {
    // Stable order across save reconstruction, even if donors were originally built in reverse.
    return (this.ordered ??= [...this.frontier.values()].sort((a, b) =>
      a.chunk === b.chunk ? Number(a.slot) - Number(b.slot) : a.chunk < b.chunk ? -1 : 1,
    ));
  }

  public increment(land: LandSample): number {
    return this.suppressed[sampleKey(land)] ? 0 : this.rate(land);
  }

  public commit(emissions: readonly string[], recovery: boolean): void {
    if (recovery) {
      for (const key of Object.keys(this.suppressed)) delete this.suppressed[key];
    } else {
      for (const key of emissions) this.suppressed[key] = true;
    }
  }

  public local(position: WorldPosition): LocalEcology | undefined {
    const tile = worldToCell(this.world.grid, position);
    if (!tile) return undefined;
    const { x, z } = position;
    const tileWater = waterAtTile(this.world, tile);
    const water =
      terrainWaterAt(this.world, x, z)?.source ?? (tileWater?.terrainShore ? undefined : tileWater);
    if (water) return { habitat: 'water', source: water.id, quality: this.quality(water.id) };
    const land = landSample(this.world, environmentCell(this.world, x, z));
    // The visible bank can extend onto a sample allocated entirely to water.
    if (!land) return tileWater ? { habitat: 'shoreline', status: 'unmeasured' } : undefined;
    const health = this.health(land);
    const key = sampleKey(land);
    const status =
      health >= settings.seedHealth
        ? 'seeding'
        : health > settings.passiveCeiling
          ? 'industrial'
          : health === settings.passiveCeiling
            ? 'ceiling'
            : this.suppressed[key]
              ? 'polluted'
              : this.frontier.has(key)
                ? 'recovering'
                : 'waiting';
    return {
      habitat: land.habitat,
      health,
      status,
      pointsPerMinute:
        status === 'recovering'
          ? (this.rate(land) * 60 * settings.cadenceTicks) / settings.recoveryTicks
          : 0,
    };
  }
}
