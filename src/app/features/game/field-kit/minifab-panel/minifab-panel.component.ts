import { Component, computed, input, linkedSignal, output, untracked } from '@angular/core';
import { QuantityControl } from '@app/shared/quantity-control/quantity-control';
import { RecipeBrowser } from '../recipe-browser/recipe-browser';
import { chargeCapacity, personalWorkSeconds } from '@content/opening';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';

import { minifabStatus } from '../../../ui/opening-labels';
import { WindingHandleComponent } from '../../winding-handle/winding-handle.component';

@Component({
  selector: 'app-minifab-panel',
  imports: [
    MaterialPlanComponent,
    WindingHandleComponent,
    RecipePreview,
    QuantityControl,
    RecipeBrowser,
  ],
  templateUrl: './minifab-panel.component.html',
  styleUrls: ['./minifab-panel.component.scss', '../craft-workspace.scss'],
  host: {
    role: 'region',
    'aria-label': 'Mini Fabricator',
    '[class.show-details]': 'showDetails()',
  },
})
export class MiniFabPanelComponent extends OpeningPanel {
  public readonly minifabStatus = minifabStatus;
  public readonly showDetails = input(false);
  public readonly browseSelection = output();
  public readonly miniRecipes = computed(() => this.recipes.filter((recipe) => recipe.minifab));
  public readonly miniRecipeId = linkedSignal({
    source: () => this.runtime.restoreRevision?.(),
    computation: () =>
      untracked(() => this.opening()?.state.minifab.request?.recipe ?? 'metal-plate'),
  });
  public readonly miniBatch = linkedSignal({
    source: () => this.runtime.restoreRevision?.(),
    computation: () =>
      untracked(() => Math.max(1, this.opening()?.state.minifab.request?.left ?? 1)),
  });

  public readonly miniRecipe = computed(() =>
    this.recipes.find((recipe) => recipe.id === this.miniRecipeId())!,
  );
  public readonly batchLimit = computed(
    () => this.catalogue().content.items[this.miniRecipe().outputs[0].item].stackLimit,
  );
  public readonly retainedHandcraftProgress = computed(() => {
    const job = this.opening()?.state.handcraft;
    return job
      ? 1 -
          job.remaining /
            personalWorkSeconds(this.recipes.find((recipe) => recipe.id === job.recipe)!)
      : 0;
  });
  public readonly operationProgress = computed(() => {
    const job = this.opening()?.state.minifab.job;
    const recipe = this.recipes.find((entry) => entry.id === job?.recipe);
    return job && recipe ? 1 - job.remaining / personalWorkSeconds(recipe) : 0;
  });
  public readonly cancelHandcraft = () =>
    this.runtime.command({ type: 'handcraft-ui', visible: false });

  public readonly capacity = computed(() =>
    chargeCapacity(this.opening()?.state.minifab.capacityLevel ?? 0),
  );

  public readonly navigate = output<OpeningDestination>();
  public readonly personalSeconds = personalWorkSeconds;

  public selectRecipe(id: string, quantity: number): void {
    const recipe = this.recipes.find((entry) => entry.id === id && entry.minifab);
    if (!recipe) return;
    this.miniRecipeId.set(id);
    const maximum =
      recipe.outputs[0] && recipe.outputs[0].item !== 'prybar' ? this.batchLimit() : 1;
    this.miniBatch.set(Math.min(maximum, quantity));
  }

  public chooseMiniRecipe(id: string): void {
    if (id !== this.miniRecipeId()) this.selectRecipe(id, 1);
    this.browseSelection.emit();
  }
}
