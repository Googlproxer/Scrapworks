import { Component, computed, input, linkedSignal, output, untracked } from '@angular/core';
import { injectControlPrompts } from '../../../controls/control-prompts';
import { InputPromptComponent } from '../../../controls/input-prompt/input-prompt.component';
import { RecipeBrowser } from '../recipe-browser/recipe-browser';
import { chargeCapacity, personalWorkSeconds } from '@content/opening';
import { RecipePreview } from '../../recipe-preview/recipe-preview';
import { OpeningPanel } from '../opening-panel';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';

import { minifabStatus } from '../../../ui/opening-labels';
import { craftMultiplier, craftMultiplierInputs } from '../craft-multiplier';
import { WindingHandleComponent } from '../../winding-handle/winding-handle.component';

@Component({
  selector: 'app-minifab-panel',
  imports: [
    InputPromptComponent,
    MaterialPlanComponent,
    WindingHandleComponent,
    RecipePreview,
    RecipeBrowser,
  ],
  templateUrl: './minifab-panel.component.html',
  styleUrls: ['../panel.scss', '../craft-workspace.scss', './minifab-panel.component.scss'],
  host: {
    role: 'region',
    'aria-label': 'Mini Fabricator',
    '[class.show-details]': 'showDetails()',
  },
})
export class MiniFabPanelComponent extends OpeningPanel {
  public readonly minifabStatus = minifabStatus;
  public readonly operationProgress = input<number | null>(null);
  public readonly showDetails = input(false);
  public readonly browseSelection = output();
  public readonly miniRecipes = computed(() => this.recipes.filter((recipe) => recipe.minifab));
  public readonly miniRecipeId = linkedSignal({
    source: () => this.runtime.restoreRevision?.(),
    computation: () =>
      untracked(() => this.opening()?.state.minifab.request?.recipe ?? 'metal-plate'),
  });
  private readonly prompts = injectControlPrompts();
  public readonly multiplier = computed(() => craftMultiplierInputs(this.prompts));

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
  public readonly cancelHandcraft = () =>
    this.runtime.command({ type: 'handcraft-ui', visible: false });

  public readonly capacity = computed(() =>
    chargeCapacity(this.opening()?.state.minifab.capacityLevel ?? 0),
  );

  /** Null while there is nothing to cancel. Items stay in the buffers when the bag is full. */
  public readonly cancelLabel = computed(() => {
    const mini = this.opening()?.state.minifab;
    if (mini?.request || mini?.job) return 'Cancel request';
    return mini?.input.length || mini?.output.length ? 'Return items' : null;
  });

  public readonly navigate = output<OpeningDestination>();
  public readonly personalSeconds = personalWorkSeconds;

  public selectRecipe(id: string): void {
    if (this.recipes.some((entry) => entry.id === id && entry.minifab)) this.miniRecipeId.set(id);
  }

  /** Click requests one; Shift, Ctrl and both multiply it, up to one output stack. */
  public request(event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>): void {
    const quantity = Math.min(this.batchLimit(), craftMultiplier(event));
    this.runtime.command({ type: 'minifab', recipe: this.miniRecipeId(), quantity });
  }

  /** Keyboard activation keeps the modifiers a synthesized click would drop. */
  public requestFromKey(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.repeat) return;
    event.preventDefault();
    if (event.target instanceof HTMLButtonElement && !event.target.disabled) this.request(event);
  }

  public chooseMiniRecipe(id: string): void {
    if (id !== this.miniRecipeId()) this.selectRecipe(id);
    this.browseSelection.emit();
  }
}
