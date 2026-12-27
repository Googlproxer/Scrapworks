import { CANNING_JOBS, canningJob } from '@content/canisters';
import { energyRules } from '@content/environment';
import { FACTORY_SETTINGS, RECYCLER_OUTCOMES } from '@content/factory';
import { RESEARCH_LAB_RULES } from '@content/first-factory';
import {
  extractionCycle,
  generatorCycle,
  laboratoryCycle,
  recyclingCycle,
  type WorkCycle,
} from '@content/machine-rates';
import { nurseryRecipe, type OpeningCatalogue } from '@content/opening';
import { isExtractor } from '@contracts/factory';
import type { Inspection } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';

/** What a machine is set to do, at full power and without waiting, or null when it is not set. */
export function machineCycle(
  { building, machine }: Inspection['entity'],
  world: WorldView | null,
  catalogue: OpeningCatalogue,
): WorkCycle | null {
  const kind = building?.buildingId;
  if (!machine) return null;
  if (isExtractor(kind)) {
    const deposit = world?.deposits.find(({ id }) => id === machine.deposit);
    const cycle = extractionCycle(kind, deposit?.kind ?? 'scrap', FACTORY_SETTINGS);
    // Damaged land slows a deposit, and the machine's next neighbour has to live with that.
    return { ...cycle, seconds: cycle.seconds / (machine.job?.flow ?? 1) };
  }
  switch (kind) {
    case 'recycler':
      return recyclingCycle(FACTORY_SETTINGS, RECYCLER_OUTCOMES);
    case 'laboratory': {
      const next = world?.opening?.state.researchQueue[0];
      const technology = catalogue.technologies.find(({ id }) => id === next);
      return technology ? laboratoryCycle(technology, RESEARCH_LAB_RULES.rate) : null;
    }
    case 'coal-generator':
      return generatorCycle(energyRules(catalogue).coalJoules);
    case 'canning-station':
      return canningJob(machine.job?.recipe) ?? CANNING_JOBS[0];
    case 'nursery':
      return nurseryRecipe(catalogue) ?? null;
    default:
      return catalogue.recipes.find(({ id }) => id === machine.recipe) ?? null;
  }
}
