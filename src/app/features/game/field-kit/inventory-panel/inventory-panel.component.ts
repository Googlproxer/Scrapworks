import { Component, computed, inject } from '@angular/core';
import { OpeningPanel } from '../opening-panel';
import { InventorySlotsComponent } from '../../inventory-slots/inventory-slots.component';
import { InventoryAssignments, type EquipSlot } from '../../inventory-slots/inventory-assignments';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

@Component({
  selector: 'app-inventory-panel',
  imports: [InventorySlotsComponent, ItemSprite],
  templateUrl: './inventory-panel.component.html',
  styleUrls: ['../panel.scss', './inventory-panel.component.scss'],
  host: { role: 'region', 'aria-labelledby': 'bag-title' },
})
export class InventoryPanelComponent extends OpeningPanel {
  public readonly assignments = inject(InventoryAssignments);

  public readonly sockets = computed(() => {
    const opening = this.opening();
    return [
      { slot: 'tool', label: 'Tool', takes: 'prybar', item: opening?.tool ?? null },
      {
        slot: 'minifab',
        label: 'MiniFab',
        takes: 'minifab',
        item: opening?.state.minifab.owned ? 'minifab' : null,
      },
    ] as const satisfies readonly {
      slot: EquipSlot;
      label: string;
      takes: string;
      item: string | null;
    }[];
  });

  /** With a bag item selected the socket receives it; otherwise a filled socket unequips. */
  public activateSocket(slot: EquipSlot, filled: boolean): void {
    if (this.assignments.activate({ kind: slot })) return;
    if (filled) this.assignments.unequip(slot);
  }
}
