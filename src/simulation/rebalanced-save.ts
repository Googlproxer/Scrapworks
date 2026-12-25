import { extractionTime, FACTORY_SETTINGS, MACHINES, RECYCLER_OUTCOMES } from '@content/factory';
import { openingCatalogue, personalWorkSeconds, type OpeningCatalogue } from '@content/opening';
import {
  isExtractor,
  type FactoryJob,
  type MachineData,
  type MachineKind,
} from '@contracts/factory';
import type { OpeningData } from '@contracts/opening';
import type { InventoryData, ItemStack, SimulationSnapshot } from '@contracts/simulation';
import { canningJob } from '@content/canisters';
import { sameData } from '@core/data-equality';
import { transact } from './domain/inventory';
import { preparePlayerSave } from './player-save';

const copies = (stacks: readonly ItemStack[]): ItemStack[] => stacks.map((stack) => ({ ...stack }));

/**
 * Prepare a save for play. A save holds work that was timed and priced by the balance it was made
 * under, so a balance change makes some of it impossible under today's numbers. Such a save is
 * fitted to today's balance and then checked in full again. Anything else wrong is still refused.
 */
export function loadPlayerSave(value: unknown): SimulationSnapshot {
  try {
    return preparePlayerSave(value);
  } catch (refused) {
    let fitted: SimulationSnapshot;
    try {
      fitted = preparePlayerSave(fitToBalance(value as SimulationSnapshot));
    } catch {
      throw refused;
    }
    return fitted;
  }
}

/** Finished research stays finished, and work in progress keeps what was already put in. */
function fitToBalance(save: SimulationSnapshot): SimulationSnapshot {
  const catalogue = openingCatalogue(save.contentVersion)!;
  return {
    ...save,
    resources: { ...save.resources, research: fitResearch(save.resources.research, catalogue) },
    entities: save.entities.map((source) => {
      if (source.opening) {
        const player = structuredClone(source);
        fitOpening(player.opening!, player.inventory!, catalogue);
        return player;
      }
      if (!source.machine) return source;
      const machine = structuredClone(source.machine);
      fitMachine(machine, source.building!.buildingId as MachineKind, catalogue);
      return { ...source, machine };
    }),
  };
}

function fitResearch(
  research: SimulationSnapshot['resources']['research'],
  { technologies }: OpeningCatalogue,
): SimulationSnapshot['resources']['research'] {
  return Object.fromEntries(
    Object.entries(research).map(([id, ledger]) => {
      const { costs, seconds } = technologies.find((technology) => technology.id === id)!;
      const cycles = Math.max(...costs.map(({ quantity }) => quantity));
      // Research that has become cheaper still needs its last payment to finish.
      const paid = ledger.unlocked
        ? cycles
        : Math.min(cycles - 1, Math.max(0, ...Object.values(ledger.consumed)));
      const start = (paid * seconds) / cycles;
      const end = ((paid + 1) * seconds) / cycles;
      return [
        id,
        {
          unlocked: ledger.unlocked,
          work: ledger.unlocked ? seconds : Math.min(end, Math.max(start, ledger.work)),
          consumed: paid
            ? Object.fromEntries(
                costs.map(({ item, quantity }) => [item, Math.min(paid, quantity)]),
              )
            : {},
        },
      ];
    }),
  );
}

function fitMachine(machine: MachineData, kind: MachineKind, { recipes }: OpeningCatalogue): void {
  machine.requested = Math.min(machine.requested, MACHINES[kind].watts);
  machine.allocated = Math.min(machine.allocated, machine.requested);
  const { job, random } = machine;
  if (!job) return;

  const fit = (seconds: number, inputs: readonly ItemStack[], outputs: readonly ItemStack[]) => {
    const fitted: Partial<FactoryJob> = {
      remaining: Math.min(job.remaining, seconds),
      inputs: copies(inputs),
      outputs: copies(outputs),
    };
    Object.assign(job, fitted);
  };

  if (kind === 'recycler')
    fit(
      FACTORY_SETTINGS.recyclerSeconds,
      [{ item: 'scrap', quantity: FACTORY_SETTINGS.recyclerInput }],
      RECYCLER_OUTCOMES[random.sequence[random.cursor - 1]],
    );
  else if (isExtractor(kind))
    fit(
      extractionTime(kind, job.outputs[0].item),
      job.inputs,
      job.outputs.map(({ item, quantity }) => ({
        item,
        quantity: Math.min(quantity, FACTORY_SETTINGS.extractionQuantity),
      })),
    );
  else {
    const recipe = canningJob(job.recipe) ?? recipes.find(({ id }) => id === machine.recipe)!;
    fit(recipe.seconds, recipe.inputs, recipe.outputs);
  }
}

function fitOpening(
  opening: OpeningData,
  bag: InventoryData,
  { content, recipes }: OpeningCatalogue,
): void {
  const { minifab, handcraft } = opening;
  opening.salvage = null;
  if (handcraft) {
    const recipe = recipes.find(({ id }) => id === handcraft.recipe)!;
    if (sameData(handcraft.inputs, recipe.inputs))
      handcraft.remaining = Math.min(handcraft.remaining, personalWorkSeconds(recipe));
    else {
      // The bag always keeps room for the ingredients of the item being made.
      transact(bag, [], handcraft.inputs, content);
      opening.handcraft = null;
      opening.handcraftVisible = opening.handcraftSuspended = false;
    }
  }
  if (!minifab.job) return;
  const { job, input } = minifab;
  const recipe = recipes.find(({ id }) => id === job.recipe)!;

  const held = (item: string) => input.find((stack) => stack.item === item)?.quantity ?? 0;

  if (recipe.inputs.every(({ item, quantity }) => held(item) === quantity))
    job.remaining = Math.min(job.remaining, personalWorkSeconds(recipe));
  else {
    // Hand the ingredients back; the request stays and collects the new amounts.
    if (transact(bag, [], input, content)) minifab.input = [];
    minifab.job = null;
    minifab.status = 'requested';
  }
}
