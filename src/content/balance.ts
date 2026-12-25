import type { MachineKind } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';

/**
 * Game balance that the balancing tool (/dev/balance) can change. The catalogues give every
 * recipe, technology and machine its starting numbers. `balance-tuning.ts` holds the numbers that
 * have been tuned since, and wins. This file has no runtime imports, so Node tools can load it.
 */
export const STARTING_NUMBERS = Object.freeze({
  /** Ore, coal and everything else that is not scrap. */
  extractionSeconds: 2,
  scrapExtractionSeconds: 2,
  extractionQuantity: 4,
  /** How many times faster than the first extractor a deep extractor works. */
  deepExtractionSpeed: 2,
  recyclerSeconds: 8,
  recyclerInput: 8,
  laboratoryRate: 4,
  handSalvageSeconds: 3,
  prybarSalvageSeconds: 1,
});

export type BalanceNumber = keyof typeof STARTING_NUMBERS;
export type BalanceNumbers = Readonly<Record<BalanceNumber, number>>;

/** Numbers that count whole items. The others may be fractions. */
const WHOLE_NUMBERS: readonly BalanceNumber[] = ['extractionQuantity', 'recyclerInput'];

export const isWholeNumber = (key: BalanceNumber): boolean => WHOLE_NUMBERS.includes(key);

export type RecyclerOutcomes = readonly (readonly ItemStack[])[];

/** A shuffled five-result bag has at most two consecutive missing-type outcomes across bags. */
export const STARTING_OUTCOMES: RecyclerOutcomes = [
  [
    { item: 'plate', quantity: 3 },
    { item: 'wire', quantity: 1 },
    { item: 'scrap', quantity: 1 },
  ],
  [
    { item: 'plate', quantity: 1 },
    { item: 'wire', quantity: 4 },
    { item: 'scrap', quantity: 2 },
  ],
  [
    { item: 'plate', quantity: 2 },
    { item: 'wire', quantity: 3 },
    { item: 'scrap', quantity: 1 },
  ],
  [
    { item: 'wire', quantity: 6 },
    { item: 'scrap', quantity: 2 },
  ],
  [
    { item: 'plate', quantity: 3 },
    { item: 'scrap', quantity: 2 },
  ],
];

export interface RecipeTuning {
  readonly seconds?: number;
  readonly personalSeconds?: number;
  readonly inputs?: readonly ItemStack[];
  readonly outputs?: readonly ItemStack[];
}

export interface TechnologyTuning {
  readonly seconds?: number;
  readonly costs?: readonly ItemStack[];
}

/** Only what differs from the starting numbers. Recipes and technologies are for new-game rules. */
export interface BalanceTuning {
  readonly numbers?: Partial<BalanceNumbers>;
  readonly recyclerOutcomes?: RecyclerOutcomes;
  readonly watts?: Partial<Readonly<Record<MachineKind, number>>>;
  readonly recipes?: Readonly<Record<string, RecipeTuning>>;
  readonly technologies?: Readonly<Record<string, TechnologyTuning>>;
}

export const balanceNumbers = (tuning: BalanceTuning): BalanceNumbers =>
  Object.freeze({ ...STARTING_NUMBERS, ...tuning.numbers });

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const LARGEST = 1_000_000;

function fields(value: unknown, where: string, allowed?: readonly string[]): [string, unknown][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${where} is not a set of values.`);
  const entries = Object.entries(value);
  for (const [key] of entries)
    if (allowed ? !allowed.includes(key) : !ID.test(key))
      throw new Error(`${where} has an unknown entry: ${key.slice(0, 64)}.`);
  return entries;
}

function amount(value: unknown, where: string, whole = false): number {
  if (
    typeof value !== 'number' ||
    !(value > 0) ||
    value > LARGEST ||
    (whole && !Number.isInteger(value))
  )
    throw new Error(`${where} must be ${whole ? 'a whole number' : 'a number'} above zero.`);
  return value;
}

function stacks(value: unknown, where: string): ItemStack[] {
  if (!Array.isArray(value) || !value.length || value.length > 8)
    throw new Error(`${where} is not a list of items.`);
  const items = value.map((entry: unknown): ItemStack => {
    const { item, quantity } = Object.fromEntries(fields(entry, where, ['item', 'quantity']));
    if (typeof item !== 'string' || !ID.test(item)) throw new Error(`${where} names no item.`);
    return { item, quantity: amount(quantity, where, true) };
  });
  if (new Set(items.map(({ item }) => item)).size !== items.length)
    throw new Error(`${where} lists an item twice.`);
  return items;
}

/** Check tuning that came from outside the program and return a clean copy of it. */
export function readTuning(value: unknown): BalanceTuning {
  const readers: Record<string, (value: unknown) => unknown> = {
    numbers: (numbers) =>
      Object.fromEntries(
        fields(numbers, 'Numbers', Object.keys(STARTING_NUMBERS)).map(([key, n]) => [
          key,
          amount(n, key, isWholeNumber(key as BalanceNumber)),
        ]),
      ),
    recyclerOutcomes: (outcomes) => {
      // A save remembers its place in the shuffled bag, so the bag keeps its size.
      if (!Array.isArray(outcomes) || outcomes.length !== STARTING_OUTCOMES.length)
        throw new Error(`A recycler has ${STARTING_OUTCOMES.length} results.`);
      return outcomes.map((outcome) => stacks(outcome, 'A recycler result'));
    },
    watts: (watts) =>
      Object.fromEntries(fields(watts, 'Power').map(([kind, n]) => [kind, amount(n, kind)])),
    recipes: (recipes) => entries(recipes, 'Recipes', ['inputs', 'outputs'], true),
    technologies: (technologies) => entries(technologies, 'Research', ['costs'], false),
  };

  function entries(
    value: unknown,
    where: string,
    lists: readonly string[],
    personal: boolean,
  ): unknown {
    const times = personal ? ['seconds', 'personalSeconds'] : ['seconds'];
    return Object.fromEntries(
      fields(value, where).map(([id, entry]) => [
        id,
        Object.fromEntries(
          fields(entry, id, [...times, ...lists]).map(([key, part]) => [
            key,
            lists.includes(key) ? stacks(part, `${id} ${key}`) : amount(part, `${id} ${key}`),
          ]),
        ),
      ]),
    );
  }

  return Object.fromEntries(
    fields(value, 'The balance', Object.keys(readers)).map(([key, part]) => [
      key,
      readers[key](part),
    ]),
  );
}
