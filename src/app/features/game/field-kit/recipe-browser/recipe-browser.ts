import { Component, computed, input, linkedSignal, output } from '@angular/core';
import type { OpeningRecipe } from '@content/opening';
import { CANISTER } from '@content/canisters';
import { isPlaceable } from '@content/factory';
import { isTransportKind } from '@content/transport';
import { isItemStorage } from '@contracts/factory';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

const categories = [
  'All',
  'Parts & tools',
  'Machines',
  'Transport',
  'Power',
  'Restoration',
] as const;

type Category = (typeof categories)[number];

function categoryFor(recipe: OpeningRecipe): Category {
  const item = recipe.outputs[0]?.item;
  if (isItemStorage(item) || isTransportKind(item)) return 'Transport';
  if (
    item &&
    [
      'power-connection',
      'power-pylon',
      'solar-panel',
      'wind-turbine',
      'battery',
      'coal-generator',
    ].includes(item)
  )
    return 'Power';
  if (
    item &&
    [
      'pipe',
      'pipe-junction',
      'water-pump',
      'water-return',
      'water-treatment',
      'water-tank',
      'canning-station',
      CANISTER,
      'greenhouse',
      'heated-greenhouse',
      'glasshouse',
      'nursery',
      'air-scrubber',
    ].includes(item)
  )
    return 'Restoration';
  return isPlaceable(item) ? 'Machines' : 'Parts & tools';
}

let nextBrowser = 0;

@Component({
  selector: 'app-recipe-browser',
  imports: [ItemSprite],
  templateUrl: './recipe-browser.html',
  styleUrl: './recipe-browser.scss',
})
export class RecipeBrowser {
  public readonly recipes = input.required<readonly OpeningRecipe[]>();
  public readonly ledgers = input<Readonly<Record<string, { readonly unlocked: boolean }>>>();
  public readonly selected = input.required<string>();
  public readonly label = input('Recipes');
  public readonly showCategories = input(true);
  public readonly disabled = input(false);
  /** An extra line for a recipe's tooltip, by recipe id. */
  public readonly details = input<Readonly<Record<string, string>>>({});
  public readonly choose = output<string>();
  public readonly categories = categories;
  public readonly category = linkedSignal<string, Category>({
    source: this.selected,
    computation: (id, previous) => {
      const category = previous?.value ?? 'All';
      const selected = this.recipes().find((recipe) => recipe.id === id);
      return category === 'All' || (selected && categoryFor(selected) === category)
        ? category
        : 'All';
    },
  });
  public readonly categoryId = `recipe-category-${nextBrowser++}`;

  public chooseCategory(value: string): void {
    const entry = categories.find((category) => category === value);
    if (entry) this.category.set(entry);
  }

  public readonly visible = computed(() =>
    this.recipes().filter(
      (recipe) => this.category() === 'All' || categoryFor(recipe) === this.category(),
    ),
  );
}
