import { Component, computed } from '@angular/core';
import { FACTORY_SETTINGS } from '@content/factory';
import { OpeningPanel } from '../opening-panel';
import { EnvironmentPanelComponent } from '../environment-panel/environment-panel.component';
import { MACHINE_STATUS } from '../machine-advice';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { ProblemsListComponent } from '../../factory-problems/problems-list/problems-list.component';

@Component({
  selector: 'app-factory-panel',
  imports: [ItemSprite, EnvironmentPanelComponent, ProblemsListComponent],
  templateUrl: './factory-panel.component.html',
  styleUrl: './factory-panel.component.scss',
})
export class FactoryPanelComponent extends OpeningPanel {
  public readonly world = this.runtime.world;
  public readonly settings = FACTORY_SETTINGS;
  public readonly status = MACHINE_STATUS;
  public readonly openingMachines = computed(() => {
    const opening = this.world()?.factory?.opening;
    return [
      { kind: 'extractor', machine: opening?.extractor },
      { kind: 'recycler', machine: opening?.recycler },
    ];
  });
  public readonly counts = computed(() => {
    const counts = new Map<string, number>();
    for (const building of this.world()?.buildings ?? []) {
      if (building.buildingId !== 'test-building')
        counts.set(building.buildingId, (counts.get(building.buildingId) ?? 0) + 1);
    }
    return [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([kind, quantity]) => ({ kind, quantity }));
  });
}
