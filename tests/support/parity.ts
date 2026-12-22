import assert from 'node:assert/strict';

/** Repeatable random choices for scripts that run on two implementations at once. */
export function randomSource(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  return {
    below,
    chance: (probability: number) => next() < probability,
    pick: <T>(values: readonly T[]) => values[below(values.length)],
  };
}
export type Random = ReturnType<typeof randomSource>;

/** Deep equality that forgives rounding, for figures that two implementations add up differently. */
export function closeTo(actual: unknown, expected: unknown, label: string, tolerance = 1e-4): void {
  // A total that nothing has added to yet may be missing on one side only.
  if (typeof actual === 'number') expected ??= 0;
  if (typeof expected === 'number') actual ??= 0;
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Object.is(actual, expected)) return;
    assert(
      Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
      `${label}: ${actual} instead of ${expected}`,
    );
  } else if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    for (const key of keys)
      closeTo(
        (actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key],
        `${label} ${key}`,
        tolerance,
      );
  } else assert(actual === expected, `${label}: ${String(actual)} instead of ${String(expected)}`);
}
