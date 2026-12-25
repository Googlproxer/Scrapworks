import { Component, computed, inject, input, output, signal } from '@angular/core';
import { perMinute, roundRate, type Amount } from '@content/machine-rates';
import { itemName } from '../balance-rules';
import { BalanceStore } from '../balance-store';
import { buildsEquipment, type MachineWork } from '../machine-work';

/** Every machine and what it uses and makes in a minute, like the labels on the machines. */
@Component({
  selector: 'app-machine-list',
  templateUrl: './machine-list.component.html',
  styleUrl: './machine-list.component.scss',
})
export class MachineListComponent {
  private readonly store = inject(BalanceStore);
  public readonly selected = input<string | null>(null);
  public readonly choose = output<string>();
  protected readonly buildings = signal(false);
  protected readonly rows = computed(() => {
    const game = new Map(this.store.gameWork().map((work) => [work.id, work]));
    return this.store
      .work()
      .filter((work) => this.buildings() || !buildsEquipment(work))
      .map((work) => {
        const uses = this.rates(work, work.inputs);
        const makes = this.rates(work, work.outputs);
        const before = game.get(work.id);
        return {
          id: work.id,
          machine: itemName(work.machine),
          name: work.name,
          uses,
          makes,
          changed:
            !!before &&
            (String(this.rates(before, before.inputs)) !== String(uses) ||
              String(this.rates(before, before.outputs)) !== String(makes)),
        };
      });
  });

  private rates(work: MachineWork, amounts: readonly Amount[]): readonly string[] {
    return amounts.map(
      (amount) => `${roundRate(perMinute(work, amount))} ${itemName(amount.item)}`,
    );
  }
}
