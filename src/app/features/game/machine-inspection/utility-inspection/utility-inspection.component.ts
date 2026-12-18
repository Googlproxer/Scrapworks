import { Component, computed, signal } from '@angular/core';
import type { CardinalDirection, FluidCommand } from '@contracts/environment';
import { ENVIRONMENT_SETTINGS, UTILITIES, isUtilityKind, fluidPorts } from '@content/environment';
import { OpeningPanel } from '../../field-kit/opening-panel';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { HelpHint } from '@app/shared/help-hint/help-hint';

@Component({
  imports: [ItemSprite, HelpHint],
  selector: 'app-utility-inspection',
  styleUrl: './utility-inspection.component.scss',
  templateUrl: './utility-inspection.component.html',
})
export class UtilityInspectionComponent extends OpeningPanel {
  public readonly directions: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];
  public readonly settings = ENVIRONMENT_SETTINGS;
  public readonly batteryCapacity = ENVIRONMENT_SETTINGS.batteryJoules / 1000;
  /** Rules for how water moves through this kind of equipment, behind the water ? help. */
  public readonly waterHelp = computed(() =>
    this.selected()?.building?.buildingId === 'water-treatment'
      ? 'Raw water needs treatment power. Clean source water passes through without treatment work or electricity cost. Dismantling returns water in the connected network to its extraction sources.'
      : 'Water keeps its source and quality as it moves. A full buffer backs flow up upstream. Dismantling returns water in the connected network to its extraction sources.',
  );
  public readonly world = this.runtime.world;
  public readonly environment = computed(() => this.world()?.factory?.environment);
  public readonly selected = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.selectedEntityId() && detail.entity.machine?.utility
      ? detail.entity
      : null;
  });
  public readonly ports = computed(() => {
    const building = this.selected()?.building;
    return fluidPorts(building?.buildingId ?? '', building?.pipeTurn);
  });
  public readonly connections = computed(
    () =>
      this.environment()?.connections.filter(
        (e) => e.from === this.selected()?.id || e.to === this.selected()?.id,
      ) ?? [],
  );
  public readonly notice = signal('');
  public readonly coalTransition = computed(() => {
    if (this.selected()?.building?.buildingId !== 'coal-generator') return null;
    const utility = this.selected()?.machine?.utility;
    if (utility?.phase === 'starting')
      return {
        value: utility.transition,
        max: this.settings.coalStartSeconds,
        label: 'Coal startup progress',
      };
    if (utility?.phase === 'stopping')
      return {
        value: this.settings.coalStopSeconds - utility.transition,
        max: this.settings.coalStopSeconds,
        label: 'Coal shutdown progress',
      };
    return null;
  });
  public readonly water = computed(() => {
    const data = this.selected()?.machine?.utility,
      batches = [...(data?.water ?? []), ...(data?.clean ?? [])];
    const volume = batches.reduce((n, b) => n + b.volume, 0);
    const kind = this.selected()?.building?.buildingId;
    return {
      volume,
      capacity: isUtilityKind(kind) ? UTILITIES[kind].litres : 0,
      quality: volume ? batches.reduce((n, b) => n + b.volume * b.quality, 0) / volume : 0,
      sources:
        [...new Set(batches.map((b) => b.source))]
          .map(
            (source) =>
              `${source}: ${this.seconds(batches.filter((b) => b.source === source).reduce((n, b) => n + b.volume, 0))} L`,
          )
          .join(', ') || 'None',
    };
  });
  public readonly hydraulicStatus = computed(() => {
    const entity = this.selected(),
      kind = entity?.building?.buildingId;
    if (!entity?.machine?.enabled) return 'Disabled; buffered water is retained.';
    const water = this.water();
    if (water.capacity && water.volume >= water.capacity - 1e-8)
      return 'Buffer full; upstream flow backs up and the pump stops until room is available.';
    if (
      kind === 'water-pump' &&
      this.environment()?.sources.find((s) => s.id === entity.machine?.utility?.source)?.volume ===
        0
    )
      return 'Lake empty; natural refill allows pumping to resume.';
    if (kind === 'water-treatment')
      return 'Clean water bypasses at no cost; other water needs treatment power.';
    return 'Flowing through available buffers.';
  });

  public send(command: FluidCommand): void {
    this.runtime.requestWorkExit(() => {
      const result = this.runtime.command(command);
      this.notice.set(
        result.status === 'queued'
          ? 'Pipe request queued; completion or rejection appears in notifications.'
          : 'Pipe controls are unavailable while suspended.',
      );
    });
  }

  public endpoint(id: string): string {
    const building = this.world()?.buildings.find((candidate) => candidate.id === id);
    return building ? this.name(building.buildingId) : 'Removed equipment';
  }

  public overflow(direction: CardinalDirection | null): void {
    const target = this.selected()?.id;
    if (target) this.send({ type: 'fluid-overflow', target, direction });
  }
}
