import { Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { itemName, type Finding, type SavedFactory, type SavedThing } from '../save-factory';

const SHOWN = 200;

const matches = (thing: SavedThing, words: readonly string[]): boolean => {
  const { machine, building } = thing.entity;
  const text = [
    thing.id,
    thing.name,
    thing.type,
    thing.statusLabel,
    machine?.recipe,
    machine?.deposit,
    building && `${building.cell?.column},${building.cell?.row}`,
    ...thing.holding.map(({ item }) => itemName(item)),
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => text.includes(word));
};

/** Find a building or anything else in the save by name, ID, type, state or contents. */
@Component({
  selector: 'app-thing-list',
  imports: [DecimalPipe],
  templateUrl: './thing-list.component.html',
  styleUrl: './thing-list.component.scss',
})
export class ThingListComponent {
  public readonly factory = input.required<SavedFactory>();
  public readonly selected = input<string | null>(null);
  /** Show only what one finding is about. */
  public readonly finding = input<Finding | null>(null);
  public readonly choose = output<string>();
  public readonly clearFinding = output<void>();
  protected readonly search = signal('');
  protected readonly types = computed(() => {
    const types = new Map<string, { type: string; name: string; count: number }>();
    for (const { type, name, entity } of this.factory().things) {
      const known = types.get(type);
      if (known) known.count++;
      else
        types.set(type, {
          type,
          name: entity.deposit ? 'Deposit' : entity.pile ? 'Dropped items' : name,
          count: 1,
        });
    }
    return [...types.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly type = linkedSignal({ source: this.factory, computation: () => '' });
  private readonly found = computed(() => {
    const { things, byId } = this.factory();
    const finding = this.finding();
    if (finding) return finding.ids.flatMap((id) => byId.get(id) ?? []);
    const type = this.type();
    const words = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    return things.filter((thing) => (!type || thing.type === type) && matches(thing, words));
  });
  protected readonly total = computed(() => this.found().length);
  protected readonly shown = computed(() => this.found().slice(0, SHOWN));
}
