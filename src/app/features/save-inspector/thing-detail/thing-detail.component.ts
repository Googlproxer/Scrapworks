import { Component, computed, input, output } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { DataTreeComponent } from '../data-tree/data-tree.component';
import { itemName, portViews, type SavedFactory } from '../save-factory';

const DIRECTIONS = { in: 'takes', out: 'gives', either: 'takes or gives' } as const;

/** One thing in the save: its state, what it holds, what it is connected to, and its raw record. */
@Component({
  selector: 'app-thing-detail',
  imports: [DecimalPipe, DataTreeComponent],
  templateUrl: './thing-detail.component.html',
  styleUrl: './thing-detail.component.scss',
})
export class ThingDetailComponent {
  public readonly factory = input.required<SavedFactory>();
  public readonly selected = input<string | null>(null);
  public readonly choose = output<string>();
  protected readonly itemName = itemName;
  protected readonly thing = computed(() => this.factory().byId.get(this.selected() ?? '') ?? null);
  protected readonly ports = computed(() => {
    const thing = this.thing();
    if (!thing) return [];
    return portViews(this.factory(), thing).map((port) => ({
      ...port,
      label: `${port.port}, ${DIRECTIONS[port.direction]} ${port.medium}`,
      targetName: this.name(port.target),
    }));
  });
  protected readonly wires = computed(() => {
    const id = this.thing()?.id;
    return (this.factory().linksOf.get(id ?? '') ?? [])
      .filter(({ medium }) => medium === 'power')
      .map(({ from, to }) => (from === id ? to : from))
      .map((target) => ({ target, targetName: this.name(target) }));
  });
  protected readonly facts = computed(() => {
    const thing = this.thing();
    if (!thing) return [];
    const { position, entity, statusLabel } = thing;
    const { machine, building, transport } = entity;
    const facts: { label: string; value: string }[] = [{ label: 'ID', value: thing.id }];

    const add = (label: string, value: string | null | undefined) => {
      if (value) facts.push({ label, value });
    };

    add('State', statusLabel);
    if (position)
      add('Position', [position.x, position.y, position.z].map((n) => n.toFixed(2)).join(', '));
    if (building?.cell)
      add(
        'Grid tile',
        `${building.cell.column}, ${building.cell.row}, turned ${building.rotation * 90}°`,
      );
    if (transport)
      add('Belt', transport.turn === 'straight' ? 'Straight' : `Turns ${transport.turn}`);
    if (transport && thing.type === 'sorter')
      add(
        'Filters',
        ['left', 'right', 'front']
          .map((side, lane) => `${side}: ${this.filter(transport.filters?.[lane])}`)
          .join(', '),
      );
    if (machine) {
      add('Switched', machine.enabled ? 'On' : 'Off');
      add('Recipe', machine.recipe && itemName(machine.recipe));
      add('Deposit', machine.deposit);
      if (machine.job) add('Time left', `${machine.job.remaining.toFixed(1)} s`);
      if (machine.requested || machine.allocated)
        add('Power', `${machine.allocated.toFixed(0)} of ${machine.requested.toFixed(0)} W`);
      if (machine.utility) {
        const litres = [...machine.utility.water, ...machine.utility.clean].reduce(
          (sum, { volume }) => sum + volume,
          0,
        );
        if (litres) add('Water', `${litres.toFixed(1)} L`);
        if (machine.utility.charge)
          add('Charge', `${(machine.utility.charge / 1000).toFixed(1)} kJ`);
      }
    }
    return facts;
  });
  protected readonly stocks = computed(() => {
    const { entity } = this.thing() ?? {};
    if (!entity) return [];
    return [
      { label: 'Carrying', slots: entity.inventory?.slots },
      { label: 'Input', slots: entity.machine?.input?.slots },
      { label: 'In work', slots: entity.machine?.job?.inputs },
      { label: 'Output', slots: entity.machine?.output?.slots },
      { label: 'Cargo', slots: entity.vehicle?.cargo?.slots },
      {
        label: 'On the belt',
        slots: entity.transport?.units?.map(({ item }) => ({ item, quantity: 1 })),
      },
      { label: 'Holds', slots: entity.pile ? [entity.pile] : undefined },
      {
        label: 'Left',
        slots: entity.deposit && [{ item: entity.deposit.kind, quantity: entity.deposit.quantity }],
      },
    ].flatMap(({ label, slots }) =>
      slots ? [{ label, size: slots.length, stacks: slots.flatMap((stack) => stack ?? []) }] : [],
    );
  });

  private name(id: string | null): string {
    return id === null ? '' : (this.factory().byId.get(id)?.name ?? 'Missing');
  }

  private filter(value: string | null | undefined): string {
    return value === 'any' ? 'anything' : value ? itemName(value).toLowerCase() : 'closed';
  }
}
