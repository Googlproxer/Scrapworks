import { Component, computed } from '@angular/core';
import { FACTORY_SETTINGS } from '@content/factory';
import { POWER_SOURCE_KINDS } from '@contracts/factory';
import { OpeningPanel } from '../opening-panel';
import { EnvironmentPanelComponent } from '../environment-panel/environment-panel.component';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { machinesOnNetwork } from '../../machine-inspection/inspection-status/machine-status';
import { ProblemsListComponent } from '../../factory-problems/problems-list/problems-list.component';

/**
 * Factory overview: problems first, then placed equipment, power and the environment.
 * Every meter is always drawn so nothing moves as the factory changes state.
 */
@Component({
  selector: 'app-factory-panel',
  imports: [ItemSprite, HelpHint, EnvironmentPanelComponent, ProblemsListComponent],
  templateUrl: './factory-panel.component.html',
  styleUrl: './factory-panel.component.scss',
})
export class FactoryPanelComponent extends OpeningPanel {
  public readonly world = this.runtime.world;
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
  public readonly power = computed(() => {
    const factory = this.world()?.factory;
    const env = factory?.environment;
    const available = factory?.available ?? 0;
    const requested = factory?.requested ?? 0;
    const used = factory?.used ?? 0;
    const windWatts = factory
      ? (FACTORY_SETTINGS.windFloorWatts + FACTORY_SETTINGS.windVariableWatts * factory.wind) *
        (factory.windScale ?? 1)
      : 0;
    return {
      available,
      requested,
      used,
      curtailed: factory?.curtailed ?? 0,
      unmet: Math.max(0, requested - used),
      stored: (env?.storedEnergy ?? 0) / 1000,
      capacity: (env?.storageCapacity ?? 0) / 1000,
      batteryRate: env?.batteryRate ?? 0,
      forecast: env?.forecastRenewable ?? 0,
      sources: [
        {
          item: 'solar-panel',
          label: 'Solar daylight',
          value: `${Math.round((factory?.daylight ?? 0) * 100)}%`,
        },
        { item: 'wind-turbine', label: 'Wind per turbine', value: `${Math.round(windWatts)} W` },
        {
          item: 'coal-generator',
          label: 'Coal generation',
          value: `${Math.round(env?.coalUsed ?? 0)} W`,
        },
      ],
    };
  });
  /** One row per wired network holding a generator or battery, in the simulation's order. */
  public readonly networks = computed(() =>
    (this.world()?.factory?.networks ?? []).map((network, index) => {
      const consumers =
        machinesOnNetwork(network, this.world()?.buildings) -
        Object.values(network.sources).reduce((sum, count) => sum + (count ?? 0), 0);
      return {
        id: network.id,
        name: `Network ${index + 1}`,
        machines: consumers === 1 ? '1 machine' : `${Math.max(0, consumers)} machines`,
        sources: POWER_SOURCE_KINDS.flatMap((item) => {
          const count = network.sources[item] ?? 0;
          return count ? [{ item, count, name: this.name(item) }] : [];
        }),
        available: network.available,
        used: network.used,
        unmet: Math.max(0, network.requested - network.used),
        stored: network.stored / 1000,
        capacity: network.capacity / 1000,
      };
    }),
  );
  public readonly powerHelp =
    'Machines share generation only within a common wired network. The meters above total every network; each network below shows its own load and batteries. ' +
    'Solar follows daylight, rain lowers solar and raises wind, and a Dunkelflaute reduces both. ' +
    'Batteries store surplus; stored energy or optional coal covers shortages, and work safely waits when power runs short.';

  public watts(value: number): string {
    return `${Math.round(Math.max(0, value))} W`;
  }

  public kilojoules(value: number): string {
    return Math.max(0, value).toFixed(1);
  }

  public signed(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} W`;
  }
}
