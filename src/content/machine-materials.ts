import type { MachineKind } from '@contracts/factory';
import { LEGACY_OPENING } from './opening';
import { RECYCLER_OUTCOMES } from './factory';
import { canFabricate } from './first-factory';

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

  if (kind === 'recycler')
    return {
      input: ['scrap'],
      output: unique(RECYCLER_OUTCOMES.flatMap((r) => r.map((s) => s.item))),
    };
  if (kind === 'extractor') return { input: [], output: ['scrap', 'coal'] };
  if (kind === 'coal-generator') return { input: ['coal'], output: [] };
  if (kind === 'laboratory')
    return {
      input: unique(catalogue.technologies.flatMap((t) => t.costs.map((s) => s.item))),
      output: [],
    };
  const tier =
    kind === 'basic-fabricator' ? 'basic' : kind === 'medium-fabricator' ? 'medium' : null;
  const recipe = catalogue.recipes.find((r) => r.id === recipeId);
  return tier && recipe && canFabricate(recipe, tier, catalogue.content.technologies)
    ? {
        input: unique(recipe.inputs.map((s) => s.item)),
        output: unique(recipe.outputs.map((s) => s.item)),
      }
    : { input: [], output: [] };
}
