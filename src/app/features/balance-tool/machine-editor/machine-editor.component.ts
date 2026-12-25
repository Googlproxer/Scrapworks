import { Component, computed, inject, input, output } from '@angular/core';
import { isExtractor } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import { extractionTime } from '@content/factory';
import { personalWorkSeconds } from '@content/opening';
import type { BalanceNumber } from '@content/balance';
import { perMinute, roundRate, type Amount } from '@content/machine-rates';
import { itemName, scrapValue } from '../balance-rules';
import { BalanceStore } from '../balance-store';
import { buildsEquipment, matches, wholeSteps, type MachineWork } from '../machine-work';
import { NumberFieldComponent } from '../number-field/number-field.component';

type Side = 'inputs' | 'outputs';

interface AmountRow {
  readonly side: Side;
  readonly amount: Amount;
  readonly name: string;
  readonly rate: number;
  readonly game: number | null;
  readonly gameRate: number | null;
  /** Averages come from the results below, and a price of one kit is fixed by the research. */
  readonly editable: boolean;
}

const OUTCOME_ITEMS = ['plate', 'wire', 'scrap'];

/** Change one machine's numbers and see which machines keep pace with it. */
@Component({
  selector: 'app-machine-editor',
  imports: [NumberFieldComponent],
  templateUrl: './machine-editor.component.html',
  styleUrl: './machine-editor.component.scss',
})
export class MachineEditorComponent {
  protected readonly store = inject(BalanceStore);
  public readonly selected = input<string | null>(null);
  public readonly choose = output<string>();
  protected readonly outcomeItems = OUTCOME_ITEMS;
  protected readonly itemName = itemName;
  protected readonly round = roundRate;
  protected readonly work = computed(() =>
    this.store.work().find(({ id }) => id === this.selected()),
  );
  private readonly before = computed(() =>
    this.store.gameWork().find(({ id }) => id === this.selected()),
  );
  protected readonly machine = computed(() => itemName(this.work()?.machine ?? ''));
  protected readonly game = computed(() => ({
    seconds: this.before()?.seconds ?? null,
    watts: this.before()?.watts ?? null,
  }));
  protected readonly amounts = computed((): readonly AmountRow[] => {
    const work = this.work();
    if (!work) return [];
    const before = this.before();
    return (['inputs', 'outputs'] as const).flatMap((side) =>
      work[side].map((amount) => {
        const old = before?.[side].find(({ item }) => item === amount.item);
        return {
          side,
          amount,
          name: itemName(amount.item),
          rate: perMinute(work, amount),
          game: old?.quantity ?? null,
          gameRate: before && old ? perMinute(before, old) : null,
          editable:
            isExtractor(work.machine) ||
            (work.machine === 'recycler' && side === 'inputs') ||
            (!!work.recipe && !(side === 'outputs' && buildsEquipment(work))),
        };
      }),
    );
  });
  protected readonly neighbours = computed(() => {
    const work = this.work();
    if (!work) return [];
    const all = this.store.work();
    return [
      { title: 'Fed by', empty: 'Nothing feeds it.', found: matches(work, all, 'inputs') },
      {
        title: 'Feeds',
        empty: 'No machine uses what it makes.',
        found: matches(work, all, 'outputs'),
      },
    ];
  });
  protected readonly adjustable = computed(() => this.work()?.machine !== 'coal-generator');
  /** Laboratory pace belongs to the technology, so only the laboratory's own speed is here. */
  protected readonly laboratory = computed(() => this.work()?.machine === 'laboratory');
  protected readonly personal = computed(() => {
    const id = this.work()?.recipe;

    const seconds = (catalogue: ReturnType<typeof this.store.rules>['catalogue']) => {
      const recipe = catalogue.recipes.find((entry) => entry.id === id);
      return recipe?.handcraft ? personalWorkSeconds(recipe) : null;
    };

    return {
      value: seconds(this.store.rules().catalogue),
      game: seconds(this.store.game().catalogue),
    };
  });
  protected readonly outcomes = computed(() => {
    const rules = this.store.rules();
    const game = this.store.game().outcomes;

    const amount = (outcome: readonly ItemStack[] | undefined, item: string) =>
      outcome?.find((stack) => stack.item === item)?.quantity ?? 0;

    return rules.outcomes.map((outcome, at) => ({
      worth: scrapValue(rules, outcome),
      amounts: OUTCOME_ITEMS.map((item) => ({
        item,
        quantity: amount(outcome, item),
        game: amount(game[at], item),
      })),
    }));
  });

  protected setSeconds(seconds: number): void {
    const work = this.work()!;
    const value = wholeSteps(seconds);
    if (work.recipe) this.store.setRecipe(work.recipe, { seconds: value });
    else if (work.machine === 'deep-extractor') {
      // It works a number of times faster than the first extractor, whatever it extracts.
      const first = extractionTime('extractor', work.outputs[0].item, this.store.rules().numbers);
      this.store.setNumber('deepExtractionSpeed', first / value);
    } else this.store.setNumber(this.secondsKey(work), value);
  }

  /** A rate is a batch size over a time. The batch stays and the time follows. */
  protected setRate({ amount }: AmountRow, rate: number): void {
    this.setSeconds((amount.quantity / rate) * 60);
  }

  protected setQuantity({ side, amount }: AmountRow, quantity: number): void {
    const work = this.work()!;
    if (!work.recipe) {
      const key = isExtractor(work.machine) ? 'extractionQuantity' : 'recyclerInput';
      return this.store.setNumber(key, quantity);
    }
    this.store.setRecipe(work.recipe, {
      [side]: work[side].map(({ item, quantity: old }) => ({
        item,
        quantity: item === amount.item ? quantity : old,
      })),
    });
  }

  protected setPersonal(seconds: number): void {
    this.store.setRecipe(this.work()!.recipe!, { personalSeconds: seconds });
  }

  private secondsKey({ machine, outputs }: MachineWork): BalanceNumber {
    if (machine !== 'extractor') return 'recyclerSeconds';
    return outputs[0].item === 'scrap' ? 'scrapExtractionSeconds' : 'extractionSeconds';
  }
}
