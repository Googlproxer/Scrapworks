import { Component, computed, linkedSignal, output, untracked } from '@angular/core';
import { chargeCapacity, personalWorkSeconds } from '@content/opening';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';

import { minifabStatus } from '../../../ui/opening-labels';
import { WindingHandleComponent } from '../../winding-handle/winding-handle.component';

@Component({
  selector: 'app-minifab-panel',
  imports: [MaterialPlanComponent, WindingHandleComponent, ItemSprite, RecipePreview],
  templateUrl: './minifab-panel.component.html',
  styleUrl: './minifab-panel.component.scss',
  host: { role: 'region', 'aria-labelledby': 'minifab-title' },
})
export class MiniFabPanelComponent extends OpeningPanel {
  public readonly minifabStatus = minifabStatus;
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
  public readonly batchOptions = computed(() => {
    const options =
      this.miniRecipeId() === 'scrap-prybar'
        ? [1]
        : [1, 5, 10, 25, 100].filter((quantity) => quantity <= this.batchLimit());
    return [...new Set([...options, this.miniBatch()])].sort((a, b) => a - b);
  });
  public readonly retainedHandcraftProgress = computed(() => {
    const job = this.opening()?.state.handcraft;
    return job
      ? 1 -
          job.remaining /
            personalWorkSeconds(this.recipes.find((recipe) => recipe.id === job.recipe)!)
      : 0;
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

  public chooseMiniRecipe(event: Event): void {
    this.miniRecipeId.set((event.target as HTMLSelectElement).value);
    this.miniBatch.set(1);
  }

  public chooseMiniBatch(event: Event): void {
    this.miniBatch.set(Number((event.target as HTMLSelectElement).value));
  }
}
