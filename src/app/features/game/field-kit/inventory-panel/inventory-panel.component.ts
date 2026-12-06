import { Component, inject } from '@angular/core';
import { OpeningPanel } from '../opening-panel';
import { InventorySlotsComponent } from '../../inventory-slots/inventory-slots.component';
import { InventoryAssignments } from '../../inventory-slots/inventory-assignments';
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
}
