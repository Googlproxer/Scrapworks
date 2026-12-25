import { perMinute, roundRate, type Amount, type WorkCycle } from '@content/machine-rates';

/** A cycle's rates in words, such as "Uses 12 Metal plate a minute. Makes 6 Mechanical part a minute." */
export function ratesText(cycle: WorkCycle, name: (item: string) => string): string {
  const side = (verb: string, amounts: readonly Amount[]) =>
    amounts.length
      ? [
          `${verb} ${amounts
            .map((amount) => `${roundRate(perMinute(cycle, amount))} ${name(amount.item)}`)
            .join(', ')} a minute.`,
        ]
      : [];

  return [...side('Uses', cycle.inputs), ...side('Makes', cycle.outputs)].join(' ');
}
