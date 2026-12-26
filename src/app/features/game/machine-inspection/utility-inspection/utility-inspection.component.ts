import { Component, computed, signal } from '@angular/core';
import type { CardinalDirection, FluidCommand } from '@contracts/environment';
import { ENVIRONMENT_SETTINGS, UTILITIES, isUtilityKind } from '@content/environment';
import { MachineRatesComponent } from '../machine-rates/machine-rates.component';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { flowLines, isFlowing } from './water-flow';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { HelpHint } from '@app/shared/help-hint/help-hint';

@Component({
  imports: [ItemSprite, HelpHint, MachineRatesComponent],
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
  private readonly detail = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.selectedEntityId() && detail.entity.machine?.utility
      ? detail
      : null;
  });
  public readonly selected = computed(() => this.detail()?.entity ?? null);
  /** Water can pass through a full buffer, so its movement is shown apart from its level. */
  public readonly flows = computed(() => {
    const detail = this.detail();
    return detail ? flowLines(detail.entity.building!.buildingId, detail.flow) : [];
  });
  /** Pipes only carry water through, so their fill level is not shown; tanks and machines keep it. */
  public readonly showsStoredWater = computed(() => {
    const kind = this.selected()?.building?.buildingId;
    return kind !== 'pipe' && kind !== 'pipe-junction';
  });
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
    const flowing = isFlowing(this.detail()?.flow);
    if (!flowing && water.capacity && water.volume >= water.capacity - 1e-8)
      return 'Buffer full and nothing is flowing.';
    if (
      kind === 'water-pump' &&
      this.environment()?.sources.find((s) => s.id === entity.machine?.utility?.source)?.volume ===
        0
    )
      return 'Lake empty. Pumping resumes as it refills.';
    return flowing ? 'Water is flowing.' : 'No water is flowing.';
  });

  /** Two decimals below 1 L/s, where a greenhouse's sip would otherwise look like a rounding. */
  public litresPerSecond(rate: number): string {
    return `${rate.toFixed(rate < 0.995 ? 2 : 1)} L/s`;
  }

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

  public overflow(direction: CardinalDirection | null): void {
    const target = this.selected()?.id;
    if (target) this.send({ type: 'fluid-overflow', target, direction });
  }
}
