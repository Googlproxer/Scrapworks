import { Component, computed } from '@angular/core';
import { energyRules } from '@content/environment';
import { FACTORY_SETTINGS, RECYCLER_OUTCOMES } from '@content/factory';
import { RESEARCH_LAB_RULES } from '@content/first-factory';
import {
  extractionCycle,
  generatorCycle,
  laboratoryCycle,
  perMinute,
  recyclingCycle,
  roundRate,
  type Amount,
  type WorkCycle,
} from '@content/machine-rates';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { ratesText } from './rates-text';

interface MachineRates {
  readonly cycle: WorkCycle;
  readonly note: string;
}

const NOTHING: WorkCycle = { seconds: 1, inputs: [], outputs: [] };

/**
 * What the inspected machine uses and makes in a minute, so players can match one machine to the
 * next. The rates are for uninterrupted work at full power and do not move as the machine cycles.
 */
@Component({
  selector: 'app-machine-rates',
  imports: [ItemSprite],
  templateUrl: './machine-rates.component.html',
  styleUrl: './machine-rates.component.scss',
})
export class MachineRatesComponent extends OpeningPanel {
  private readonly entity = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.machineInspectionId() ? detail.entity : null;
  });

  private readonly rates = computed<MachineRates>(() => {
    const entity = this.entity();
    const machine = entity?.machine;
    switch (entity?.building?.buildingId) {
      case 'recycler':
        return {
          cycle: recyclingCycle(FACTORY_SETTINGS, RECYCLER_OUTCOMES),
          note: 'At full power, on average',
        };
      case 'extractor': {
        const deposit = this.runtime.world()?.deposits.find(({ id }) => id === machine?.deposit);
        const cycle = extractionCycle(deposit?.kind ?? 'scrap', FACTORY_SETTINGS);
        const flow = machine?.job?.flow ?? 1;
        return flow < 1
          ? {
              cycle: { ...cycle, seconds: cycle.seconds / flow },
              note: `Slowed to ${Math.round(flow * 100)}% by damaged land`,
            }
          : { cycle, note: 'At full power' };
      }
      case 'laboratory': {
        const next = this.opening()?.state.researchQueue[0];
        const technology = this.technologies.find(({ id }) => id === next);
        return technology
          ? {
              cycle: laboratoryCycle(technology, RESEARCH_LAB_RULES.rate),
              note: 'At full power, for this research',
            }
          : { cycle: NOTHING, note: 'Queue research to see what it uses' };
      }
      case 'coal-generator':
        return {
          cycle: generatorCycle(energyRules(this.catalogue()).coalJoules),
          note: 'At full output',
        };
      default: {
        const recipe = this.recipes.find(({ id }) => id === machine?.recipe);
        return { cycle: recipe ?? NOTHING, note: 'At full power' };
      }
    }
  });

  protected readonly note = computed(() => this.rates().note);
  protected readonly inputs = computed(() => this.perMinute(this.rates().cycle.inputs));
  protected readonly outputs = computed(() => this.perMinute(this.rates().cycle.outputs));
  protected readonly text = computed(() => ratesText(this.rates().cycle, this.name));

  private perMinute(amounts: readonly Amount[]) {
    const { cycle } = this.rates();
    return amounts.map((amount) => ({
      item: amount.item,
      rate: roundRate(perMinute(cycle, amount)),
    }));
  }
}
