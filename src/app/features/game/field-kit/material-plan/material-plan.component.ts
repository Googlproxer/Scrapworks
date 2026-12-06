import { Component, computed, input, linkedSignal, output } from '@angular/core';
import { ITEM_NAMES } from '@content/opening';
import type { ItemStack } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';
import {
  catalogueFor,
  materialPlan,
  type MaterialGoal,
  type OpeningDestination,
} from '../opening-plan';

@Component({
  selector: 'app-material-plan',
  templateUrl: './material-plan.component.html',
  styleUrl: './material-plan.component.scss',
})
export class MaterialPlanComponent {
  public readonly world = input.required<WorldView | null>();
  public readonly goal = input.required<MaterialGoal>();
  public readonly navigate = output<OpeningDestination>();
  public readonly expanded = input(false);
  public readonly open = linkedSignal(() => this.expanded());
  public readonly plan = computed(() => materialPlan(this.world(), this.goal()));

  public itemName(item: string): string {
    return ITEM_NAMES[item] ?? item;
  }

  public technologyName(id: string): string {
    return (
      catalogueFor(this.world()).technologies.find((technology) => technology.id === id)?.name ?? id
    );
  }

  public materials(stacks: readonly ItemStack[], multiplier = 1): string {
    return stacks
      .map(({ item, quantity }) => `${quantity * multiplier} ${this.itemName(item)}`)
      .join(', ');
  }
}
