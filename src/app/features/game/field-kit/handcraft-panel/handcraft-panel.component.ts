import { Component, computed, input, linkedSignal, output, untracked } from '@angular/core';
import { QuantityControl } from '@app/shared/quantity-control/quantity-control';
import { RecipeBrowser } from '../recipe-browser/recipe-browser';
import { handcraftBagOutput } from '@simulation/domain/work';
import { planTransaction } from '@simulation/domain/inventory';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';
import { personalWorkSeconds } from '@content/opening';

@Component({
  selector: 'app-handcraft-panel',
  imports: [MaterialPlanComponent, RecipePreview, QuantityControl, RecipeBrowser],
  templateUrl: './handcraft-panel.component.html',
  styleUrls: ['../panel.scss', '../craft-workspace.scss'],
  host: {
    role: 'region',
    'aria-label': 'Handcrafting',
    '[class.show-details]': 'showDetails()',
  },
})
export class HandcraftPanelComponent extends OpeningPanel {
  public readonly recipeId = linkedSignal({
    source: () => this.runtime.restoreRevision?.(),
    computation: () => untracked(() => this.opening()?.state.handcraft?.recipe ?? 'scrap-prybar'),
  });

  public readonly batch = linkedSignal({
    source: () => this.runtime.restoreRevision?.(),
    computation: () => untracked(() => this.opening()?.state.handcraft?.unitsLeft ?? 1),
  });
  public readonly showDetails = input(false);
  public readonly browseSelection = output();
  public readonly handRecipes = computed(() => this.recipes.filter((recipe) => recipe.handcraft));
  public readonly batchLimit = computed(() => {
    const output = this.recipe().outputs[0];
    return output ? this.catalogue().content.items[output.item].stackLimit : 1;
  });

  public readonly affordable = computed(() => {
    const opening = this.opening();
    if (!opening || (opening.state.minifab.owned && this.recipeId() === 'base-minifab')) return 0;
    const recipe = this.recipe();
    let slots = [...opening.bag.slots];
    let tool = opening.tool;
    let count = 0;
    for (; count < this.batchLimit(); count++) {
      const output = handcraftBagOutput(recipe, tool);
      const next = planTransaction({ slots }, recipe.inputs, output, this.catalogue().content);
      if (!next) break;
      slots = next;
      if (recipe.id === 'scrap-prybar' && !tool) tool = 'prybar';
    }
    return count;
  });

  public readonly cancelHandcraft = () =>
    this.runtime.command({ type: 'handcraft-ui', visible: false });

  public readonly recipe = computed(() =>
    this.recipes.find((recipe) => recipe.id === this.recipeId())!,
  );

  public readonly navigate = output<OpeningDestination>();
  public readonly personalSeconds = personalWorkSeconds;

  public selectRecipe(id: string, quantity: number): void {
    const recipe = this.recipes.find((entry) => entry.id === id && entry.handcraft);
    if (!recipe) return;
    this.recipeId.set(id);
    const maximum =
      recipe.outputs[0] && recipe.outputs[0].item !== 'prybar' ? this.batchLimit() : 1;
    this.batch.set(Math.min(maximum, quantity));
  }

  public chooseRecipe(id: string): void {
    if (id !== this.recipeId()) this.selectRecipe(id, 1);
    this.browseSelection.emit();
  }

  public craft(): void {
    this.runtime.command({ type: 'handcraft-ui', visible: true });
    this.runtime.command({ type: 'craft', recipe: this.recipeId(), quantity: this.batch() });
  }

  public handcraftProgress(): number {
    const job = this.opening()?.state.handcraft;
    return job
      ? 1 -
          job.remaining /
            personalWorkSeconds(this.recipes.find((recipe) => recipe.id === job.recipe)!)
      : 0;
  }
}
