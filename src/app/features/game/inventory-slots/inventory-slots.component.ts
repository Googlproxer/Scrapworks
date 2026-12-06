import { Component, inject, input, signal } from '@angular/core';
import { ITEM_NAMES } from '@content/opening';
import type { ItemStack } from '@contracts/simulation';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { InventoryAssignments } from './inventory-assignments';

@Component({
  imports: [ItemSprite],
  selector: 'app-inventory-slots',
  templateUrl: './inventory-slots.component.html',
  styleUrl: './inventory-slots.component.scss',
})
export class InventorySlotsComponent {
  public readonly slots = input.required<readonly (Readonly<ItemStack> | null)[]>();
  public readonly label = input.required<string>();
  public readonly interactive = input(false);
  public readonly editor = inject(InventoryAssignments, { optional: true });
  public readonly described = signal<Readonly<ItemStack> | null>(null);

  public selected(item: string): boolean {
    const source = this.editor?.selection();
    return source?.kind === 'bag' && source.item === item;
  }

  public purpose(item: string): string {
    if (item === 'prybar') return 'Equippable tool';
    return this.editor?.isAssignable(item) ? 'Assign to the placeable toolbar' : 'Bag material';
  }

  public name(item: string): string {
    return ITEM_NAMES[item] ?? item;
  }
}
