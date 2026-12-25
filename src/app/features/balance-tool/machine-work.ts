import { ENVIRONMENT_SETTINGS } from '@content/environment';
import { supportsFabrication, type FabricationTier } from '@content/first-factory';
import { extractionTime } from '@content/factory';
import type { OpeningRecipe } from '@content/opening';
import { RESOURCE_IDS } from '@content/resources';
import type { ExtractorKind, MachineKind } from '@contracts/factory';
import { itemName, researchCycles, type BalanceRules } from './balance-rules';

/** An average amount, so it can be a fraction. */
export interface Amount {
  readonly item: string;
  readonly quantity: number;
}

/** One thing a machine can be set to do, repeated in batches. */
export interface MachineWork {
  readonly id: string;
  readonly machine: MachineKind;
  readonly name: string;
  readonly seconds: number;
  readonly watts: number;
  readonly inputs: readonly Amount[];
  readonly outputs: readonly Amount[];
  /** The recipe behind it, when its numbers belong to one. */
  readonly recipe?: string;
}

/** Hand-only recovery of raw scrap, which no fabricator runs. */
const HAND_ONLY = ['metal-plate', 'recovered-wire'];
const EXTRACTORS: readonly ExtractorKind[] = ['extractor', 'deep-extractor'];
const TIERS: readonly FabricationTier[] = ['basic', 'medium', 'advanced'];

export function recipeMachine(recipe: OpeningRecipe): MachineKind | null {
  if (recipe.machine) return recipe.machine;
  if (HAND_ONLY.includes(recipe.id) || !recipe.outputs.length) return null;
  const tier = TIERS.find((entry) => supportsFabrication(recipe.inputs, entry));
  return tier ? `${tier}-fabricator` : null;
}

/** What one recycler batch gives on average over its shuffled bag of results. */
export function averageOutcome({ outcomes }: BalanceRules): readonly Amount[] {
  const totals = new Map<string, number>();
  for (const { item, quantity } of outcomes.flat())
    totals.set(item, (totals.get(item) ?? 0) + quantity);
  return ['plate', 'wire', 'scrap'].flatMap((item) => {
    const total = totals.get(item);
    return total ? [{ item, quantity: total / outcomes.length }] : [];
  });
}

/** Everything the machines can do, in the order a factory grows. */
export function machineWork(rules: BalanceRules): readonly MachineWork[] {
  const { numbers, machines, catalogue } = rules;
  const recipes = catalogue.recipes.flatMap((recipe): MachineWork[] => {
    const machine = recipeMachine(recipe);
    return machine
      ? [
          {
            id: recipe.id,
            machine,
            name: recipe.name,
            seconds: recipe.seconds,
            watts: machines[machine].watts,
            inputs: recipe.inputs,
            outputs: recipe.outputs,
            recipe: recipe.id,
          },
        ]
      : [];
  });
  const recycler: MachineWork = {
    id: 'recycler',
    machine: 'recycler',
    name: 'Mixed scrap',
    seconds: numbers.recyclerSeconds,
    watts: machines.recycler.watts,
    inputs: [{ item: 'scrap', quantity: numbers.recyclerInput }],
    outputs: averageOutcome(rules),
  };
  // Technologies that pay the same kits at the same pace ask the same of a laboratory.
  const laboratories = new Map<string, MachineWork>();
  for (const technology of catalogue.technologies) {
    if (!technology.costs.every(({ item }) => item.endsWith('-kit'))) continue;
    const { cycles, secondsPerCycle } = researchCycles(technology);
    const items = technology.costs.map(({ item, quantity }) => ({
      item,
      quantity: quantity / cycles,
    }));
    const key = JSON.stringify([items, secondsPerCycle]);
    if (!laboratories.has(key))
      laboratories.set(key, {
        id: `laboratory:${technology.id}`,
        machine: 'laboratory',
        name: items.map(({ item }) => itemName(item)).join(' and '),
        seconds: secondsPerCycle / numbers.laboratoryRate,
        watts: machines.laboratory.watts,
        inputs: items,
        outputs: [],
      });
  }
  const generator: MachineWork = {
    id: 'coal-generator',
    machine: 'coal-generator',
    name: 'Coal, at full output',
    seconds: (catalogue.energy?.coalJoules ?? 0) / ENVIRONMENT_SETTINGS.coalWatts,
    watts: 0,
    inputs: [{ item: 'coal', quantity: 1 }],
    outputs: [],
  };
  const consumers = [recycler, ...recipes, ...laboratories.values(), generator];
  const used = new Set(consumers.flatMap(({ inputs }) => inputs.map(({ item }) => item)));
  const extractors = EXTRACTORS.flatMap((machine) =>
    RESOURCE_IDS.filter((item) => used.has(item)).map((item): MachineWork => ({
      id: `${machine}:${item}`,
      machine,
      name: itemName(item),
      seconds: extractionTime(machine, item, numbers),
      watts: machines[machine].watts,
      inputs: [],
      outputs: [{ item, quantity: numbers.extractionQuantity }],
    })),
  );
  return [...extractors, ...consumers];
}

export const perMinute = (work: MachineWork, amount: Amount): number =>
  (amount.quantity / work.seconds) * 60;

/** The simulation finishes work on its fixed step, so a batch takes a whole number of steps. */
const STEP_SECONDS = 0.05;

export const wholeSteps = (seconds: number): number =>
  Number((Math.max(1, Math.round(seconds / STEP_SECONDS)) * STEP_SECONDS).toFixed(2));

/** Two decimals are enough to read, and a rate that is really whole looks whole. */
export const roundRate = (value: number): number => Number(value.toFixed(2));

export const buildsEquipment = ({ recipe }: MachineWork): boolean =>
  recipe !== undefined && recipe.startsWith('assemble-');

export interface MachineMatch {
  readonly item: string;
  readonly work: MachineWork;
  /** What one of the selected machine makes or uses in a minute. */
  readonly own: number;
  /** What one of the matched machine uses or makes in a minute. */
  readonly other: number;
  /** How many of the matched machine keep pace with one of the selected machine. */
  readonly count: number;
}

/** The machines that take what this one makes, or make what it takes, and how many keep pace. */
export function matches(
  work: MachineWork,
  all: readonly MachineWork[],
  side: 'inputs' | 'outputs',
): readonly MachineMatch[] {
  const opposite = side === 'outputs' ? 'inputs' : 'outputs';
  return work[side].flatMap((amount) =>
    all.flatMap((candidate) => {
      if (candidate.id === work.id || buildsEquipment(candidate)) return [];
      const met = candidate[opposite].find(({ item }) => item === amount.item);
      if (!met) return [];
      const own = perMinute(work, amount);
      const other = perMinute(candidate, met);
      return [{ item: amount.item, work: candidate, own, other, count: own / other }];
    }),
  );
}
