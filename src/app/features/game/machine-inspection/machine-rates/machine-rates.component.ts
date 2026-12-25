import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { perMinute, roundRate, type Amount } from '@content/machine-rates';
import type { ItemStack } from '@contracts/simulation';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { machineCycle } from './machine-cycle';
import { ratesText } from './rates-text';

/**
 * The items the inspected machine uses and makes: the amount in each batch, where batches are
 * alike, over the rate for a minute of steady work at full power. Nothing moves as it cycles.
 */
@Component({
  selector: 'app-machine-rates',
  imports: [ItemSprite, NgTemplateOutlet],
  templateUrl: './machine-rates.component.html',
  styleUrl: './machine-rates.component.scss',
})
export class MachineRatesComponent extends OpeningPanel {
  /** Whether to show batch amounts over the rates, for machines whose batches are all alike. */
  public readonly showBatch = input(false);

  private readonly entity = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.machineInspectionId() ? detail.entity : null;
  });

  private readonly job = computed(() => this.entity()?.machine?.job ?? null);

  private readonly cycle = computed(() => {
    const entity = this.entity();
    return entity ? machineCycle(entity, this.runtime.world(), this.catalogue()) : null;
  });

  protected readonly inputs = computed(() =>
    this.rows(this.cycle()?.inputs ?? [], this.job()?.inputs),
  );

  protected readonly outputs = computed(() =>
    this.rows(this.cycle()?.outputs ?? [], this.job()?.outputs),
  );

  protected readonly text = computed(() => {
    const cycle = this.cycle();
    if (!cycle) return '';
    const job = this.showBatch() ? this.job() : null;
    const batch = job
      ? `Committed ingredients: ${this.materials(job.inputs)}. Pending result: ${this.materials(job.outputs)}. `
      : '';
    return batch + ratesText(cycle, this.name);
  });

  private rows(amounts: readonly Amount[], batch?: readonly Readonly<ItemStack>[]) {
    const cycle = this.cycle()!;
    return amounts.map((amount) => ({
      item: amount.item,
      batch: (batch?.find(({ item }) => item === amount.item) ?? amount).quantity,
      rate: roundRate(perMinute(cycle, amount)),
    }));
  }
}
