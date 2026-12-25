import type { MachineKind } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import {
  balanceNumbers,
  STARTING_NUMBERS,
  STARTING_OUTCOMES,
  type BalanceNumber,
  type BalanceNumbers,
  type BalanceTuning,
  type RecipeTuning,
  type RecyclerOutcomes,
  type TechnologyTuning,
} from '@content/balance';
import { machineRules } from '@content/factory';
import {
  ITEM_NAMES,
  regionalOpening,
  validateOpeningCatalogue,
  type OpeningCatalogue,
  type OpeningRecipe,
  type OpeningTechnology,
} from '@content/opening';
import { sameData } from '@core/data-equality';

/** Every number the tool can show or change, with a tuning applied. */
export interface BalanceRules {
  readonly numbers: BalanceNumbers;
  readonly outcomes: RecyclerOutcomes;
  readonly machines: ReturnType<typeof machineRules>;
  readonly catalogue: OpeningCatalogue;
}

export const balanceRules = (tuning: BalanceTuning): BalanceRules => ({
  numbers: balanceNumbers(tuning),
  outcomes: tuning.recyclerOutcomes ?? STARTING_OUTCOMES,
  machines: machineRules(tuning),
  catalogue: regionalOpening(tuning),
});

export const STARTING_RULES = balanceRules({});

export const itemName = (item: string): string => ITEM_NAMES[item] ?? item;

export const NUMBER_LABELS: Readonly<Record<BalanceNumber, string>> = {
  extractionSeconds: 'Extractor: seconds for each batch, except scrap',
  scrapExtractionSeconds: 'Extractor: seconds for each batch of scrap',
  extractionQuantity: 'Extractors: items in each batch',
  deepExtractionSpeed: 'Deep extractor: speed compared with the first extractor',
  recyclerSeconds: 'Recycler: seconds for each batch',
  recyclerInput: 'Recycler: scrap in each batch',
  laboratoryRate: 'Laboratory: speed compared with field research',
  handSalvageSeconds: 'Salvage by hand: seconds for each item',
  prybarSalvageSeconds: 'Salvage with the prybar: seconds for each item',
};

const RECIPE_KEYS = ['seconds', 'personalSeconds', 'inputs', 'outputs'] as const;
const TECHNOLOGY_KEYS = ['seconds', 'costs'] as const;

/** Keep the entries of a change that differ from what they started as. */
function differing<T extends object>(
  change: T,
  start: { readonly [K in keyof T]?: unknown } | undefined,
  keys: readonly (keyof T)[],
): Partial<T> {
  return Object.fromEntries(
    keys.flatMap((key) =>
      change[key] === undefined || sameData(change[key], start?.[key]) ? [] : [[key, change[key]]],
    ),
  ) as Partial<T>;
}

const filled = (value: object) => Object.keys(value).length > 0;

/** Leave out everything that equals its starting number, in a fixed order for tidy diffs. */
export function compactTuning(tuning: BalanceTuning): BalanceTuning {
  const { catalogue, machines } = STARTING_RULES;
  const numbers = differing<Partial<BalanceNumbers>>(
    tuning.numbers ?? {},
    STARTING_NUMBERS,
    Object.keys(STARTING_NUMBERS) as BalanceNumber[],
  );
  const watts = Object.fromEntries(
    Object.keys(machines).flatMap((kind) => {
      const value = tuning.watts?.[kind as MachineKind];
      return value === undefined || value === machines[kind as MachineKind].watts
        ? []
        : [[kind, value]];
    }),
  );
  const recipes = Object.fromEntries(
    catalogue.recipes.flatMap((recipe) => {
      const change = differing<RecipeTuning>(
        tuning.recipes?.[recipe.id] ?? {},
        recipe,
        RECIPE_KEYS,
      );
      return filled(change) ? [[recipe.id, change]] : [];
    }),
  );
  const technologies = Object.fromEntries(
    catalogue.technologies.flatMap((technology) => {
      const change = differing<TechnologyTuning>(
        tuning.technologies?.[technology.id] ?? {},
        technology,
        TECHNOLOGY_KEYS,
      );
      return filled(change) ? [[technology.id, change]] : [];
    }),
  );
  return {
    ...(filled(numbers) ? { numbers } : {}),
    ...(tuning.recyclerOutcomes && !sameData(tuning.recyclerOutcomes, STARTING_OUTCOMES)
      ? { recyclerOutcomes: tuning.recyclerOutcomes }
      : {}),
    ...(filled(watts) ? { watts } : {}),
    ...(filled(recipes) ? { recipes } : {}),
    ...(filled(technologies) ? { technologies } : {}),
  };
}

export const stackText = (stacks: readonly ItemStack[]): string =>
  stacks.map(({ item, quantity }) => `${quantity} ${itemName(item)}`).join(' + ') || 'nothing';

export interface BalanceChange {
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

/** What one set of rules changes about another, in words. */
export function balanceChanges(from: BalanceRules, to: BalanceRules): readonly BalanceChange[] {
  const changes: BalanceChange[] = [];

  const compare = (
    label: string,
    before: unknown,
    after: unknown,
    text: (value: unknown) => string = String,
  ) => {
    if (!sameData(before, after)) changes.push({ label, from: text(before), to: text(after) });
  };

  const list = (value: unknown) => stackText(value as readonly ItemStack[]);

  for (const key of Object.keys(NUMBER_LABELS) as BalanceNumber[])
    compare(NUMBER_LABELS[key], from.numbers[key], to.numbers[key]);
  from.outcomes.forEach((outcome, at) =>
    compare(`Recycler: result ${at + 1}`, outcome, to.outcomes[at], list),
  );
  for (const kind of Object.keys(from.machines) as MachineKind[])
    compare(`${itemName(kind)}: watts`, from.machines[kind].watts, to.machines[kind].watts);
  const recipes = new Map(to.catalogue.recipes.map((recipe) => [recipe.id, recipe]));
  for (const before of from.catalogue.recipes) {
    const after = recipes.get(before.id)!;
    compare(`${before.name}: seconds in a machine`, before.seconds, after.seconds);
    compare(
      `${before.name}: seconds by hand`,
      before.personalSeconds ?? before.seconds,
      after.personalSeconds ?? after.seconds,
    );
    compare(`${before.name}: uses`, before.inputs, after.inputs, list);
    compare(`${before.name}: makes`, before.outputs, after.outputs, list);
  }
  const technologies = new Map(to.catalogue.technologies.map((entry) => [entry.id, entry]));
  for (const before of from.catalogue.technologies) {
    const after = technologies.get(before.id)!;
    compare(`Research ${before.name}: seconds`, before.seconds, after.seconds);
    compare(`Research ${before.name}: cost`, before.costs, after.costs, list);
  }
  return changes;
}

/** What an amount of material is worth in scrap. Work must not create or destroy value. */
export function scrapValue(
  { catalogue }: BalanceRules,
  stacks: readonly { readonly item: string; readonly quantity: number }[],
): number {
  return stacks.reduce(
    (sum, { item, quantity }) =>
      sum + (catalogue.content.items[item]?.solidValue ?? Number.NaN) * quantity,
    0,
  );
}

const processed = (recipe: OpeningRecipe) =>
  recipe.outputs.length > 0 && !recipe.id.startsWith('assemble-');

/** Why the game would refuse these numbers. Empty when they can be saved. */
export function balanceProblems(rules: BalanceRules): readonly string[] {
  const problems: string[] = [];
  const { catalogue, numbers, outcomes } = rules;

  const compare = (name: string, used: number, made: number) => {
    if (used !== made)
      problems.push(
        `${name} uses materials worth ${used} scrap but makes materials worth ${made}. The game needs these to match.`,
      );
  };

  outcomes.forEach((outcome, at) =>
    compare(`Recycler result ${at + 1}`, numbers.recyclerInput, scrapValue(rules, outcome)),
  );
  for (const recipe of catalogue.recipes.filter(processed))
    compare(recipe.name, scrapValue(rules, recipe.inputs), scrapValue(rules, recipe.outputs));
  for (const { id, name } of catalogue.blueprints)
    if (!Number.isInteger(catalogue.content.items[id].solidValue))
      problems.push(`${name} must be worth a whole amount of scrap, so that it can be recovered.`);
  if (!problems.length)
    try {
      validateOpeningCatalogue(catalogue.recipes, catalogue.technologies, catalogue);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  return problems;
}

/** Research is paid in equal cycles, each taking one of every item still owed. */
export function researchCycles({ costs, seconds }: OpeningTechnology): {
  readonly cycles: number;
  readonly secondsPerCycle: number;
} {
  const cycles = Math.max(...costs.map(({ quantity }) => quantity));
  return { cycles, secondsPerCycle: seconds / cycles };
}
