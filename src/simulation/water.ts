import type { WaterBatch, WaterSource, UtilityData } from '@contracts/environment';
import type { WorldDefinition } from '@contracts/world';
import { ENVIRONMENT_SETTINGS as settings, UTILITIES, isUtilityKind } from '@content/environment';
import type { SimulationEntity } from './opening-context';

const cleanThreshold = 100 - 1e-8;

export const isCleanWater = (quality: number) => quality >= cleanThreshold;

export const waterVolume = (batches: readonly WaterBatch[]): number => {
  let volume = 0;
  for (const batch of batches) volume += batch.volume;
  return volume;
};

export const waterQuality = (batches: readonly WaterBatch[]): number => {
  const volume = waterVolume(batches);
  return volume ? batches.reduce((n, b) => n + b.volume * b.quality, 0) / volume : 0;
};

/** Mix water in. Batches stay ordered by source, with dirty water before clean. */
export function pourWater(
  target: WaterBatch[],
  source: string,
  quality: number,
  volume: number,
): void {
  if (volume <= 0) return;
  const clean = isCleanWater(quality);
  let at = 0;
  for (; at < target.length; at++) {
    const batch = target[at];
    if (batch.source < source) continue;
    if (batch.source > source) break;
    const batchClean = isCleanWater(batch.quality);
    if (batchClean === clean) {
      const total = batch.volume + volume;
      batch.quality = clean
        ? 100
        : Math.max(0, Math.min(100, (batch.quality * batch.volume + quality * volume) / total));
      batch.volume = total;
      return;
    }
    if (batchClean) break;
  }
  const batch = { source, volume, quality: clean ? 100 : quality };
  if (at === target.length) target.push(batch);
  else target.splice(at, 0, batch);
}

export function addWater(target: WaterBatch[], batches: readonly WaterBatch[]): void {
  for (const { source, quality, volume } of batches) pourWater(target, source, quality, volume);
}

/** Drop batches that ran out. */
export function dropEmpty(batches: WaterBatch[]): void {
  for (let i = batches.length - 1; i >= 0; i--) if (batches[i].volume <= 0) batches.splice(i, 1);
}

/** Proportional source/quality withdrawal avoids preferentially consuming one source. */
export function takeWater(batches: WaterBatch[], amount: number): WaterBatch[] {
  const volume = waterVolume(batches);
  if (volume <= 0 || amount <= 0) return [];
  const fraction = Math.min(1, amount / volume);
  const taken = batches.map((b) => ({ ...b, volume: b.volume * fraction }));
  for (const b of batches) b.volume *= 1 - fraction;
  dropEmpty(batches);
  return taken;
}

export function lakeSources(definition: WorldDefinition): WaterSource[] {
  const seen = new Set<number>();
  const sources: WaterSource[] = [];
  const columns = definition.grid.columns;
  if (definition.landscape) {
    return definition.landscape.water.map(({ id, runs }) => {
      const cells = runs.flatMap(({ column, row, length }) =>
        Array.from({ length }, (_, offset) => row * columns + column + offset),
      );
      return {
        id,
        cells,
        volume: cells.length * settings.sourceLitresPerCell,
        extracted: 0,
        consumed: 0,
        returned: 0,
        refilled: 0,
        transferredIn: 0,
        transferredOut: 0,
      };
    });
  }
  for (let start = 0; start < definition.terrain.length; start++) {
    if (seen.has(start) || definition.terrain[start] !== 'water') continue;
    const cells = [start];
    seen.add(start);
    for (const cell of cells) {
      const x = cell % columns;
      for (const next of [
        x > 0 ? cell - 1 : -1,
        x < columns - 1 ? cell + 1 : -1,
        cell - columns,
        cell + columns,
      ]) {
        if (
          next >= 0 &&
          next < definition.terrain.length &&
          !seen.has(next) &&
          definition.terrain[next] === 'water'
        ) {
          seen.add(next);
          cells.push(next);
        }
      }
    }
    cells.sort((a, b) => a - b);
    sources.push({
      id: `lake:${start}`,
      cells,
      volume: cells.length * settings.sourceLitresPerCell,
      extracted: 0,
      consumed: 0,
      returned: 0,
      refilled: 0,
      transferredIn: 0,
      transferredOut: 0,
    });
  }
  return sources;
}

export const newUtility = (): UtilityData => ({
  water: [],
  clean: [],
  source: null,
  overflow: null,
  charge: 0,
  fuelEnergy: 0,
  phase: 'off',
  transition: 0,
  hold: 0,
  positive: 0,
  negative: 0,
  generated: 0,
});

export function waterCapacity(entity: SimulationEntity): number {
  const kind = entity.building?.buildingId;
  return isUtilityKind(kind) ? UTILITIES[kind].litres : 0;
}

export function waterSpace(entity: SimulationEntity): number {
  const data = entity.machine?.utility;
  return data
    ? Math.max(0, waterCapacity(entity) - waterVolume(data.water) - waterVolume(data.clean))
    : 0;
}

export function consumeWater(
  sources: WaterSource[],
  batches: WaterBatch[],
  amount: number,
): WaterBatch[] {
  const taken = takeWater(batches, amount);
  for (const batch of taken) sources.find((s) => s.id === batch.source)!.consumed += batch.volume;
  return taken;
}
