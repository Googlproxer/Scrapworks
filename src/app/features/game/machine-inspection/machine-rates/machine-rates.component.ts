import { Component, computed, input } from '@angular/core';
import { perMinute, roundRate } from '@content/machine-rates';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { machineCycle } from './machine-cycle';

/**
 * What the inspected machine takes in or gives out each minute, shown with the stacks that the
 * items pass through. The rates are for full power, and do not move as the machine cycles.
 */
@Component({
  selector: 'app-machine-rates',
  imports: [ItemSprite],
  templateUrl: './machine-rates.component.html',
  styleUrl: './machine-rates.component.scss',
})
export class MachineRatesComponent extends OpeningPanel {
  public readonly side = input.required<'input' | 'output'>();

  protected readonly rates = computed(() => {
    const detail = this.runtime.inspection();
    if (!detail || detail.id !== this.runtime.machineInspectionId()) return [];
    const cycle = machineCycle(detail.entity, this.runtime.world(), this.catalogue());
    if (!cycle) return [];
    return (this.side() === 'input' ? cycle.inputs : cycle.outputs).map((amount) => ({
      item: amount.item,
      name: this.name(amount.item),
      rate: roundRate(perMinute(cycle, amount)),
    }));
  });
}
