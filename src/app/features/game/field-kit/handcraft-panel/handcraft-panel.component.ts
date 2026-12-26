import { Component, computed, input, linkedSignal, output, untracked } from '@angular/core';
import { injectControlPrompts } from '../../../controls/control-prompts';
import { InputPromptComponent } from '../../../controls/input-prompt/input-prompt.component';
import { RecipeBrowser } from '../recipe-browser/recipe-browser';
import { handcraftBagOutput } from '@simulation/domain/work';
import { planTransaction } from '@simulation/domain/inventory';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';
import { personalWorkSeconds } from '@content/opening';
import { craftMultiplier, craftMultiplierInputs } from '../craft-multiplier';

@Component({
  selector: 'app-handcraft-panel',
  imports: [InputPromptComponent, MaterialPlanComponent, RecipePreview, RecipeBrowser],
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

  private readonly prompts = injectControlPrompts();
  public readonly multiplier = computed(() => craftMultiplierInputs(this.prompts));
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

  public selectRecipe(id: string): void {
    if (this.recipes.some((entry) => entry.id === id && entry.handcraft)) this.recipeId.set(id);
  }

  public chooseRecipe(id: string): void {
    if (id !== this.recipeId()) this.selectRecipe(id);
    this.browseSelection.emit();
  }

  /** Click crafts one; Shift, Ctrl and both multiply it, up to one output stack. */
  public craft(event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>): void {
    const quantity = Math.min(this.batchLimit(), craftMultiplier(event));
    this.runtime.command({ type: 'handcraft-ui', visible: true });
    this.runtime.command({ type: 'craft', recipe: this.recipeId(), quantity });
  }

  /** Keyboard activation keeps the modifiers a synthesized click would drop. */
  public craftFromKey(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.repeat) return;
    event.preventDefault();
    if (event.target instanceof HTMLButtonElement && !event.target.disabled) this.craft(event);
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
