import type { ExtractorKind } from '@contracts/factory';
import type { BalanceNumbers, RecyclerOutcomes } from './balance';
import { ENVIRONMENT_SETTINGS } from './environment';
import { extractionTime } from './factory';
import type { OpeningTechnology } from './opening';

/** An average amount, so it can be a fraction. */
export interface Amount {
  readonly item: string;
  readonly quantity: number;
}

/** What a machine uses and makes in one batch at full power. */
export interface WorkCycle {
  readonly seconds: number;
  readonly inputs: readonly Amount[];
  readonly outputs: readonly Amount[];
}

export const perMinute = ({ seconds }: Pick<WorkCycle, 'seconds'>, { quantity }: Amount): number =>
  (quantity / seconds) * 60;

/** Two decimals are enough to read, and a rate that is really whole looks whole. */
export const roundRate = (value: number): number => Number(value.toFixed(2));

/** What one recycler batch gives on average over its shuffled bag of results. */
export function averageOutcome(outcomes: RecyclerOutcomes): readonly Amount[] {
  const totals = new Map<string, number>();
  for (const { item, quantity } of outcomes.flat())
    totals.set(item, (totals.get(item) ?? 0) + quantity);
  return ['plate', 'wire', 'scrap'].flatMap((item) => {
    const total = totals.get(item);
    return total ? [{ item, quantity: total / outcomes.length }] : [];
  });
}

/** Research is paid in equal cycles, each taking one of every item still owed. */
export function researchCycles({ costs, seconds }: OpeningTechnology): {
  readonly cycles: number;
  readonly secondsPerCycle: number;
} {
  const cycles = Math.max(...costs.map(({ quantity }) => quantity));
  return { cycles, secondsPerCycle: seconds / cycles };
}

export const extractionCycle = (
  kind: ExtractorKind,
  item: string,
  numbers: Pick<
    BalanceNumbers,
    'extractionSeconds' | 'scrapExtractionSeconds' | 'deepExtractionSpeed' | 'extractionQuantity'
  >,
): WorkCycle => ({
  seconds: extractionTime(kind, item, numbers),
  inputs: [],
  outputs: [{ item, quantity: numbers.extractionQuantity }],
});

export const recyclingCycle = (
  { recyclerSeconds, recyclerInput }: Pick<BalanceNumbers, 'recyclerSeconds' | 'recyclerInput'>,
  outcomes: RecyclerOutcomes,
): WorkCycle => ({
  seconds: recyclerSeconds,
  inputs: [{ item: 'scrap', quantity: recyclerInput }],
  outputs: averageOutcome(outcomes),
});

export function laboratoryCycle(technology: OpeningTechnology, rate: number): WorkCycle {
  const { cycles, secondsPerCycle } = researchCycles(technology);
  return {
    seconds: secondsPerCycle / rate,
    inputs: technology.costs.map(({ item, quantity }) => ({ item, quantity: quantity / cycles })),
    outputs: [],
  };
}

/** A generator burns this at full output; it burns less while demand is lower. */
export const generatorCycle = (coalJoules: number): WorkCycle => ({
  seconds: coalJoules / ENVIRONMENT_SETTINGS.coalWatts,
  inputs: [{ item: 'coal', quantity: 1 }],
  outputs: [],
});
