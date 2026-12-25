import { Component, computed, inject } from '@angular/core';
import { researchCycles } from '@content/machine-rates';
import { itemName } from '../balance-rules';
import { BalanceStore } from '../balance-store';
import { NumberFieldComponent } from '../number-field/number-field.component';
import { handWork, researchRoute } from '../research-pace';

const FIRST_LABORATORY = 'laboratory-research';

export function clock(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** What each technology asks of the player, and how long the way to the first laboratory is. */
@Component({
  selector: 'app-research-view',
  imports: [NumberFieldComponent],
  templateUrl: './research-view.component.html',
  styleUrl: './research-view.component.scss',
})
export class ResearchViewComponent {
  protected readonly store = inject(BalanceStore);
  protected readonly itemName = itemName;
  protected readonly clock = clock;
  protected readonly rows = computed(() => {
    const rules = this.store.rules();
    const before = new Map(
      this.store.game().catalogue.technologies.map((technology) => [technology.id, technology]),
    );
    return rules.catalogue.technologies.map((technology) => {
      const game = before.get(technology.id)!;
      const hands = handWork(rules, technology.costs);
      return {
        technology,
        gameSeconds: game.seconds,
        costs: technology.costs.map(({ item, quantity }) => ({
          item,
          quantity,
          game: game.costs.find((cost) => cost.item === item)?.quantity ?? null,
        })),
        hands: hands && hands.salvageSeconds + hands.craftSeconds,
        scrap: hands?.scrap ?? null,
        laboratory: researchCycles(technology).cycles * this.laboratorySeconds(technology),
      };
    });
  });
  /** The opening, up to the point where a laboratory can be built. */
  protected readonly opening = computed(() => {
    const now = this.route(this.store.rules());
    const game = this.route(this.store.game());
    return [
      { label: 'Scrap to gather', now: String(now.scrap), was: String(game.scrap) },
      { label: 'Salvaging and crafting', now: clock(now.hands), was: clock(game.hands) },
      { label: 'Field research', now: clock(now.research), was: clock(game.research) },
    ];
  });

  protected setCost(id: string, item: string, quantity: number): void {
    const { costs } = this.store
      .rules()
      .catalogue.technologies.find((technology) => technology.id === id)!;
    this.store.setTechnology(id, {
      costs: costs.map((cost) => (cost.item === item ? { item, quantity } : cost)),
    });
  }

  private laboratorySeconds(technology: Parameters<typeof researchCycles>[0]): number {
    return researchCycles(technology).secondsPerCycle / this.store.rules().numbers.laboratoryRate;
  }

  private route(rules: ReturnType<BalanceStore['rules']>) {
    const total = { scrap: 0, hands: 0, research: 0 };
    for (const technology of researchRoute(rules.catalogue.technologies, FIRST_LABORATORY)) {
      const hands = handWork(rules, technology.costs);
      total.scrap += hands?.scrap ?? 0;
      total.hands += (hands?.salvageSeconds ?? 0) + (hands?.craftSeconds ?? 0);
      total.research += technology.seconds;
    }
    return total;
  }
}
