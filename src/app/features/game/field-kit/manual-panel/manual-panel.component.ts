import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import { ITEM_NAMES } from '@content/opening';
import type { ItemStack } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';
import { DecimalPipe, NgOptimizedImage } from '@angular/common';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { FIELD_MANUAL, type GuideObjective } from '../opening-guide';
import { catalogueFor, materialPlan, type OpeningDestination } from '../opening-plan';

interface PlanStep {
  readonly key: string;
  readonly icon: string;
  readonly name: string;
  readonly kind: string;
  readonly detail: string;
  readonly destination: OpeningDestination;
}

/**
 * Field Manual tab: a vertical topic list beside the selected entry. The current objective,
 * with its steps and materials, is the first topic, so it appears once and nothing stacks.
 */
@Component({
  selector: 'app-manual-panel',
  imports: [DecimalPipe, NgOptimizedImage, ItemSprite],
  templateUrl: './manual-panel.component.html',
  styleUrl: './manual-panel.component.scss',
})
export class ManualPanelComponent {
  public readonly world = input.required<WorldView | null>();
  public readonly objective = input.required<GuideObjective>();
  /** Label of the objective's action button, as the HUD objective card shows it. */
  public readonly actionLabel = input('');
  public readonly navigate = output<OpeningDestination>();
  public readonly topics = FIELD_MANUAL;
  /** The current objective comes first and is selected by default. */
  public readonly topicId = signal('objective');
  private readonly topicIds = ['objective', ...FIELD_MANUAL.map((topic) => topic.id)];
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  public readonly plan = computed(() => {
    const goal = this.objective().goal;
    return goal ? materialPlan(this.world(), goal) : null;
  });

  public readonly steps = computed<readonly PlanStep[]>(() => {
    const plan = this.plan();
    if (!plan) return [];
    const catalogue = catalogueFor(this.world());

    const techIcon = (id: string) =>
      catalogue.recipes.find((recipe) => recipe.technology === id)?.outputs[0]?.item ??
      catalogue.technologies.find((tech) => tech.id === id)?.costs[0]?.item ??
      '';

    const techName = (id: string) =>
      catalogue.technologies.find((tech) => tech.id === id)?.name ?? id;

    const research = new Map(plan.research);
    for (const id of plan.unavailable) if (!research.has(id)) research.set(id, []);
    return [
      ...[...research].map(([id, costs]) => ({
        key: 'research:' + id,
        icon: techIcon(id),
        name: techName(id),
        kind: 'Research',
        detail: costs.length ? 'Costs ' + this.materials(costs) : 'Paid',
        destination: { kind: 'research', id } as const,
      })),
      ...plan.construction.map(({ recipe, quantity }) => ({
        key: 'craft:' + recipe.id,
        icon: recipe.outputs[0]?.item ?? '',
        name: recipe.name,
        kind: quantity > 1 ? `Craft ×${quantity}` : 'Craft',
        detail: 'Uses ' + this.materials(recipe.inputs, quantity),
        destination: { kind: 'craft', id: recipe.id, quantity } as const,
      })),
    ];
  });

  public itemName(item: string): string {
    return ITEM_NAMES[item] ?? item;
  }

  /** Lists stacks with repeated items merged, such as two batches of the same output. */
  public materials(stacks: readonly ItemStack[], multiplier = 1): string {
    const totals = new Map<string, number>();
    for (const { item, quantity } of stacks)
      totals.set(item, (totals.get(item) ?? 0) + quantity * multiplier);
    return [...totals].map(([item, quantity]) => `${quantity} ${this.itemName(item)}`).join(', ');
  }

  public selectTopic(id: string): void {
    this.topicId.set(id);
  }

  /** Arrow keys, Home and End move between topics, following the ARIA tabs pattern. */
  public topicKey(event: KeyboardEvent): void {
    const ids = this.topicIds;
    const index = ids.indexOf(this.topicId());
    const last = ids.length - 1;
    const next =
      event.key === 'ArrowDown'
        ? (index + 1) % ids.length
        : event.key === 'ArrowUp'
          ? (index + last) % ids.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const id = ids[next];
    this.topicId.set(id);
    this.element.nativeElement.querySelector<HTMLElement>(`#manual-topic-${id}`)?.focus();
  }
}
