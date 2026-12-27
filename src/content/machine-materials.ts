import { isExtractor, isItemStorage, type MachineKind } from '@contracts/factory';
import { LEGACY_OPENING, nurseryRecipe, type OpeningCatalogue } from './opening';
import { RECYCLER_OUTCOMES } from './factory';
import { machineRunsRecipe } from './first-factory';
import { RESOURCE_IDS } from './resources';
import { CANISTER, WATER_CANISTER } from './canisters';

/** Actual configured process IO, shared by worker validation and inspection controls. */
export function machineMaterials(
  kind: MachineKind,
  recipeId: string | null,
  catalogue = LEGACY_OPENING,
): {
  readonly input: readonly string[];
  readonly output: readonly string[];
} {
  const unique = (items: readonly string[]) => [...new Set(items)].sort();

  if (isItemStorage(kind)) return { input: Object.keys(catalogue.content.items), output: [] };
  if (kind === 'recycler')
    return {
      input: ['scrap'],
      output: unique(RECYCLER_OUTCOMES.flatMap((r) => r.map((s) => s.item))),
    };
  if (isExtractor(kind)) return { input: [], output: [...RESOURCE_IDS] };
  if (kind === 'canning-station')
    return { input: [CANISTER, WATER_CANISTER], output: [CANISTER, WATER_CANISTER] };
  if (kind === 'coal-generator') return { input: ['coal'], output: [] };
  if (kind === 'laboratory')
    return {
      input: unique(catalogue.technologies.flatMap((t) => t.costs.map((s) => s.item))),
      output: [],
    };
  const recipe =
    kind === 'nursery'
      ? nurseryRecipe(catalogue)
      : catalogue.recipes.find((r) => r.id === recipeId);
  return recipe &&
    (kind === 'nursery' || machineRunsRecipe(kind, recipe, catalogue.content.technologies))
    ? {
        input: unique(recipe.inputs.map((s) => s.item)),
        output: unique(recipe.outputs.map((s) => s.item)),
      }
    : { input: [], output: [] };
}

export function acceptsMachineMaterial(
  kind: MachineKind,
  recipe: string | null,
  catalogue: OpeningCatalogue,
  item: string,
): boolean {
  return isItemStorage(kind)
    ? Object.hasOwn(catalogue.content.items, item)
    : machineMaterials(kind, recipe, catalogue).input.includes(item);
}
