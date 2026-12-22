import { Component, inject, input, output, signal } from '@angular/core';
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
  public readonly transferSource = input(false);
  /** Stacks stay readable but cannot be moved, for example from too far away. */
  public readonly transferLocked = input(false);
  public readonly acceptedTransferItems = input<readonly string[] | null>(null);
  /** Moves a stack: Shift-click, or Enter / Space from the keyboard, which cannot drag. */
  public readonly transferQuick = output<number>();
  public readonly transferStart = output<{ event: DragEvent; index: number }>();
  public readonly transferEnd = output<void>();
  public readonly editor = inject(InventoryAssignments, { optional: true });
  public readonly described = signal<Readonly<ItemStack> | null>(null);

  public canSelectTransfer(item: string): boolean {
    const allowed = this.acceptedTransferItems();
    return this.transferSource() && (allowed === null || allowed.includes(item));
  }

  public clickTransfer(event: MouseEvent, index: number): void {
    if (this.transferLocked()) return;
    // A keyboard activation reports no pointer clicks (detail 0); a plain mouse click does nothing.
    if (event.shiftKey || event.detail === 0) this.transferQuick.emit(index);
  }

  public selected(item: string): boolean {
    const source = this.editor?.selection();
    return source?.kind === 'bag' && source.item === item;
  }

  public purpose(item: string): string {
    if (item === 'prybar') return 'Equippable tool. Drag it to the tool slot to equip.';
    if (item === 'minifab') return 'Equippable MiniFab. Drag it to the MiniFab slot to equip.';
    return this.editor?.isAssignable(item)
      ? 'Shift-click to assign to the first empty toolbar slot'
      : 'Bag material';
  }

  public name(item: string): string {
    return ITEM_NAMES[item] ?? item;
  }
}
