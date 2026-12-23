import { personalWorkSeconds, type OpeningTechnology } from '@content/opening';
import { isResourceId } from '@content/resources';
import { type BalanceRules } from './balance-rules';

export interface HandWork {
  readonly scrap: number;
  readonly salvageSeconds: number;
  readonly craftSeconds: number;
}

/**
 * The time a player spends making these items alone, with the prybar and no machines. Null when
 * something in the chain needs a machine or a material that is not scrap.
 */
export function handWork(
  { catalogue, numbers }: BalanceRules,
  items: readonly { readonly item: string; readonly quantity: number }[],
): HandWork | null {
  let scrap = 0;
  let craftSeconds = 0;

  const make = (item: string, quantity: number): boolean => {
    if (item === 'scrap') {
      scrap += quantity;
      return true;
    }
    if (isResourceId(item)) return false;
    const recipe = catalogue.recipes.find(
      (entry) => entry.handcraft && entry.outputs.some((output) => output.item === item),
    );
    if (!recipe) return false;
    const batches = Math.ceil(
      quantity / recipe.outputs.find((output) => output.item === item)!.quantity,
    );
    craftSeconds += batches * personalWorkSeconds(recipe);
    return recipe.inputs.every((input) => make(input.item, input.quantity * batches));
  };

  if (!items.every(({ item, quantity }) => make(item, quantity))) return null;
  return { scrap, craftSeconds, salvageSeconds: scrap * numbers.prybarSalvageSeconds };
}

/** Technologies the player must finish before this one, itself included, in research order. */
export function researchRoute(
  technologies: readonly OpeningTechnology[],
  goal: string,
): readonly OpeningTechnology[] {
  const wanted = new Set<string>();

  const want = (id: string) => {
    if (wanted.has(id)) return;
    wanted.add(id);
    technologies.find((technology) => technology.id === id)?.requires.forEach(want);
  };

  want(goal);
  return technologies.filter(({ id }) => wanted.has(id));
}
