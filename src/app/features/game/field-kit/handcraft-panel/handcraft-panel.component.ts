import { Component, computed, linkedSignal, output, untracked } from '@angular/core';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';
import { personalWorkSeconds } from '@content/opening';

@Component({
  selector: 'app-handcraft-panel',
  imports: [MaterialPlanComponent, RecipePreview],
  templateUrl: './handcraft-panel.component.html',
  styleUrl: '../panel.scss',
  host: { role: 'region', 'aria-labelledby': 'craft-title' },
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
  public readonly customBatch = computed(() => ![1, 5, 10, 25, 100].includes(this.batch()));
  public readonly batchLimit = computed(() => {
    const output = this.recipe().outputs[0];
    return output ? this.catalogue().content.items[output.item].stackLimit : 1;
  });

  public readonly recipeResult = computed(() =>
    this.recipe().id === 'base-minifab'
      ? 'Personal Mini Fabricator'
      : this.materials(this.recipe().outputs),
  );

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

  public chooseRecipe(event: Event): void {
    this.recipeId.set((event.target as HTMLSelectElement).value);
    this.batch.set(1);
  }

  public chooseBatch(event: Event): void {
    this.batch.set(Number((event.target as HTMLSelectElement).value));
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
