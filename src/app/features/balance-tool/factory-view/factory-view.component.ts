import { Component, computed, inject, signal } from '@angular/core';
import { researchCycles, roundRate } from '@content/machine-rates';
import { itemName } from '../balance-rules';
import { BalanceStore } from '../balance-store';
import {
  AVERAGE_WIND_WATTS,
  BELT_PER_MINUTE,
  kitTechnologies,
  planFactory,
  plannableItems,
  type FactoryPlan,
  type PlanBasis,
  type PlanRequest,
  type PlateSource,
} from '../factory-plan';
import { NumberFieldComponent } from '../number-field/number-field.component';

const BASES: readonly { readonly id: PlanBasis; readonly label: string }[] = [
  { id: 'extractors', label: 'Scrap extractors running flat out' },
  { id: 'laboratories', label: 'Laboratories kept busy' },
  { id: 'per-minute', label: 'Made each minute' },
];

const SOURCES: readonly { readonly id: PlateSource; readonly label: string }[] = [
  { id: 'recycler', label: 'Recyclers' },
  { id: 'coal-smelter', label: 'Coal-fired Smelters' },
  { id: 'smelter', label: 'Electric Smelters' },
];

type Attempt =
  | { readonly plan: FactoryPlan; readonly error?: undefined }
  | { readonly plan?: undefined; readonly error: string };

/** The machines a whole factory needs, from the extractor to the goal. */
@Component({
  selector: 'app-factory-view',
  imports: [NumberFieldComponent],
  templateUrl: './factory-view.component.html',
  styleUrl: './factory-view.component.scss',
})
export class FactoryViewComponent {
  private readonly store = inject(BalanceStore);
  protected readonly bases = BASES;
  protected readonly sources = SOURCES;
  protected readonly itemName = itemName;
  protected readonly round = roundRate;
  protected readonly beltRate = BELT_PER_MINUTE;
  protected readonly request = signal<PlanRequest>({
    goal: 'sorting-logistics',
    basis: 'extractors',
    amount: 1,
    plates: 'recycler',
    returnScrap: false,
  });
  protected readonly technologies = computed(() => kitTechnologies(this.store.rules()));
  protected readonly items = computed(() => plannableItems(this.store.rules()));
  private readonly attempt = computed(() => this.tryPlan(this.store.rules()));
  private readonly before = computed(() => this.tryPlan(this.store.game()).plan);
  protected readonly plan = computed(() => this.attempt().plan ?? null);
  protected readonly error = computed(() => this.attempt().error ?? '');
  protected readonly rows = computed(() => {
    const before = new Map(this.before()?.rows.map((row) => [row.work.id, row.exact]));
    return this.plan()?.rows.map((row) => {
      const old = before.get(row.work.id);
      return {
        ...row,
        machine: itemName(row.work.machine),
        use: Math.round((row.exact / row.count) * 100),
        was: old === undefined || roundRate(old) === roundRate(row.exact) ? null : roundRate(old),
        belts: Math.max(
          0,
          ...[...row.inputs, ...row.outputs].map(({ perMinute }) => perMinute / BELT_PER_MINUTE),
        ),
      };
    });
  });
  protected readonly turbines = computed(() =>
    Math.ceil((this.plan()?.averageWatts ?? 0) / AVERAGE_WIND_WATTS),
  );
  /** Minutes this factory takes to pay for the chosen research. */
  protected readonly minutes = computed(() => {
    const plan = this.plan();
    const technology = this.technologies().find(({ id }) => id === this.request().goal);
    return plan && technology ? researchCycles(technology).cycles / plan.goalPerMinute : null;
  });

  protected change(change: Partial<PlanRequest>): void {
    this.request.update((request) => ({ ...request, ...change }));
  }

  private tryPlan(rules: ReturnType<BalanceStore['rules']>): Attempt {
    try {
      return { plan: planFactory(rules, this.request()) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
