import { energyRules } from '@content/environment';
import { supportsFabrication, type FabricationTier } from '@content/first-factory';
import {
  extractionCycle,
  generatorCycle,
  laboratoryCycle,
  perMinute,
  recyclingCycle,
  type WorkCycle,
} from '@content/machine-rates';
import type { OpeningRecipe } from '@content/opening';
import { RESOURCE_IDS } from '@content/resources';
import type { ExtractorKind, MachineKind } from '@contracts/factory';
import { itemName, type BalanceRules } from './balance-rules';

/** One thing a machine can be set to do, repeated in batches. */
export interface MachineWork extends WorkCycle {
  readonly id: string;
  readonly machine: MachineKind;
  readonly name: string;
  readonly watts: number;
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
    watts: machines.recycler.watts,
    ...recyclingCycle(numbers, rules.outcomes),
  };
  // Technologies that pay the same kits at the same pace ask the same of a laboratory.
  const laboratories = new Map<string, MachineWork>();
  for (const technology of catalogue.technologies) {
    if (!technology.costs.every(({ item }) => item.endsWith('-kit'))) continue;
    const cycle = laboratoryCycle(technology, numbers.laboratoryRate);
    const key = JSON.stringify(cycle);
    if (!laboratories.has(key))
      laboratories.set(key, {
        id: `laboratory:${technology.id}`,
        machine: 'laboratory',
        name: cycle.inputs.map(({ item }) => itemName(item)).join(' and '),
        watts: machines.laboratory.watts,
        ...cycle,
      });
  }
  const generator: MachineWork = {
    id: 'coal-generator',
    machine: 'coal-generator',
    name: 'Coal, at full output',
    watts: 0,
    ...generatorCycle(energyRules(catalogue).coalJoules),
  };
  const consumers = [recycler, ...recipes, ...laboratories.values(), generator];
  const used = new Set(consumers.flatMap(({ inputs }) => inputs.map(({ item }) => item)));
  const extractors = EXTRACTORS.flatMap((machine) =>
    RESOURCE_IDS.filter((item) => used.has(item)).map((item): MachineWork => ({
      id: `${machine}:${item}`,
      machine,
      name: itemName(item),
      watts: machines[machine].watts,
      ...extractionCycle(machine, item, numbers),
    })),
  );
  return [...extractors, ...consumers];
}

/** The simulation finishes work on its fixed step, so a batch takes a whole number of steps. */
const STEP_SECONDS = 0.05;

export const wholeSteps = (seconds: number): number =>
  Number((Math.max(1, Math.round(seconds / STEP_SECONDS)) * STEP_SECONDS).toFixed(2));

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
