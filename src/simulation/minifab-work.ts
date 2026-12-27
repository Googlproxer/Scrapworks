import { LEGACY_OPENING, personalWorkSeconds, type OpeningRecipe } from '@content/opening';
import type { MiniFabStatus, OpeningEvent } from '@contracts/session-event';
import type { ItemStack } from '@contracts/simulation';
import { available, planTransaction, transact } from './domain/inventory';
import type { OpeningContext } from './opening-context';

const copy = (items: readonly ItemStack[]): ItemStack[] => items.map((item) => ({ ...item }));

export const signature = (items: readonly ItemStack[]): string =>
  [...new Set(items.map((item) => item.item))].sort().join('|');

const take = (items: readonly ItemStack[], requested: readonly ItemStack[]): ItemStack[] => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.item, (counts.get(item.item) ?? 0) + item.quantity);
  for (const item of requested) counts.set(item.item, (counts.get(item.item) ?? 0) - item.quantity);
  return [...counts].flatMap(([item, count]) => (count > 0 ? [{ item, quantity: count }] : []));
};

/** What the MiniFab shares with the rest of the player's work. */
export interface MiniFabHost {
  emit(event: OpeningEvent): void;
  jobId(): string;
  recipeById(id: string): OpeningRecipe | undefined;
  unlocked(recipe: OpeningRecipe): boolean;
  record(recipe: OpeningRecipe): void;
}

/** Runs the player's MiniFab: fetching ingredients, crafting and handing over the results. */
export class MiniFabWork {
  /** The player has had a whole request made since the world was opened. */
  public completedRequest = false;

  public constructor(
    private readonly context: OpeningContext,
    private readonly host: MiniFabHost,
  ) {}

  private get catalogue() {
    return this.context.catalogue ?? LEGACY_OPENING;
  }

  private get state() {
    return this.context.player.opening!;
  }

  /** Unequipping replaces this record, so it is never kept. */
  private get mini() {
    return this.state.minifab;
  }

  private get bag() {
    return this.context.player.inventory!;
  }

  public setStatus(status: MiniFabStatus): void {
    const { mini } = this;
    if (mini.status === status) return;
    mini.status = status;
    this.host.emit({
      kind: 'minifab-status',
      status,
      recipe: mini.job?.recipe ?? mini.request?.recipe ?? null,
    });
  }

  /** Give the bag everything the MiniFab holds, if it all fits. */
  public returnBuffers(): void {
    const { mini } = this;
    if (
      this.state.handcraft ||
      !transact(this.bag, [], [...mini.input, ...mini.output], this.catalogue.content)
    )
      return;
    mini.input = [];
    mini.output = [];
    mini.outputRecipe = null;
  }

  private nextRecipe(recipe: OpeningRecipe, visiting = new Set<string>()): OpeningRecipe | null {
    if (visiting.has(recipe.id)) return null;
    const { mini } = this;
    const next = new Set(visiting).add(recipe.id);
    for (const input of recipe.inputs) {
      const buffered = [...mini.input, ...mini.output]
        .filter((item) => item.item === input.item)
        .reduce((sum, item) => sum + item.quantity, 0);
      if (available(this.bag, input.item) + buffered >= input.quantity) continue;
      const precursor = this.catalogue.recipes.find(
        (entry) => entry.minifab && entry.outputs.some((output) => output.item === input.item),
      );
      return precursor && this.host.unlocked(precursor) ? this.nextRecipe(precursor, next) : null;
    }
    return recipe;
  }

  /** Load the next craft, or record what it is waiting for. */
  private supply(): boolean {
    const { mini } = this;
    if (!mini.request) return false;
    const recipe = this.nextRecipe(this.host.recipeById(mini.request.recipe)!);
    if (!recipe) {
      this.setStatus('ingredients');
      return false;
    }
    if (mini.input.length && signature(mini.input) !== signature(recipe.inputs)) {
      this.setStatus('retained-inputs');
      return false;
    }
    const fromInput: ItemStack[] = [],
      fromOutput: ItemStack[] = [],
      fromBag: ItemStack[] = [];
    for (const input of recipe.inputs) {
      let left = input.quantity;
      const held = Math.min(
        left,
        mini.input
          .filter((entry) => entry.item === input.item)
          .reduce((sum, entry) => sum + entry.quantity, 0),
      );
      left -= held;
      if (held) fromInput.push({ item: input.item, quantity: held });
      const direct = Math.min(
        left,
        mini.output
          .filter((entry) => entry.item === input.item)
          .reduce((sum, entry) => sum + entry.quantity, 0),
      );
      left -= direct;
      if (direct) fromOutput.push({ item: input.item, quantity: direct });
      if (left) fromBag.push({ item: input.item, quantity: left });
    }
    if (this.state.handcraft && fromBag.length) {
      this.setStatus('handcraft');
      return false;
    }
    const remainingOutput = take(mini.output, fromOutput);
    let nextSlots = planTransaction(this.bag, fromBag, [], this.catalogue.content);
    if (!nextSlots) {
      this.setStatus('ingredients');
      return false;
    }
    let delivered = false;
    // The output holds one craft, so anything still in it must go to the bag first.
    if (remainingOutput.length) {
      const afterDelivery =
        !this.state.handcraft &&
        planTransaction({ slots: nextSlots }, [], remainingOutput, this.catalogue.content);
      if (!afterDelivery) {
        this.setStatus('output-full');
        return false;
      }
      nextSlots = afterDelivery;
      delivered = true;
    }
    this.bag.slots = nextSlots;
    mini.output = delivered ? [] : remainingOutput;
    if (!mini.output.length) mini.outputRecipe = null;
    const residue = take(mini.input, fromInput);
    mini.input = [...residue, ...copy(recipe.inputs)];
    mini.job = { id: this.host.jobId(), recipe: recipe.id, remaining: personalWorkSeconds(recipe) };
    this.setStatus('making');
    return true;
  }

  public step(delta: number): void {
    const { mini } = this;
    if (!mini.owned) return;

    // Completed output delivery is transfer only. Next intake may genuinely free a bag slot.
    const deliver = () => {
      if (
        mini.output.length &&
        !this.state.handcraft &&
        transact(this.bag, [], mini.output, this.catalogue.content)
      ) {
        mini.output = [];
        mini.outputRecipe = null;
      }
    };

    deliver();
    if (!mini.request && !mini.job) {
      this.returnBuffers();
      return;
    }
    let remaining = delta;
    for (let bounded = 0; bounded < 16 && remaining > 1e-10; bounded++) {
      if (!mini.job && !this.supply()) break;
      deliver();
      const job = mini.job!,
        recipe = this.host.recipeById(job.recipe)!;
      const charged = mini.charge > 1e-10;
      const speed = charged ? 2 : 1;
      const interval = Math.min(remaining, job.remaining / speed, charged ? mini.charge : Infinity);
      job.remaining = Math.max(0, job.remaining - interval * speed);
      if (charged) mini.charge = Math.max(0, mini.charge - interval);
      remaining -= interval;
      if (job.remaining > 1e-9) continue;
      mini.input = take(mini.input, recipe.inputs);
      mini.output.push(...copy(recipe.outputs));
      mini.outputRecipe = recipe.id;
      this.host.record(recipe);
      mini.job = null;
      if (mini.request?.recipe === recipe.id && --mini.request.left === 0) {
        this.completedRequest = true;
        mini.request = null;
        this.setStatus('completed');
      }
      deliver();
      if (!mini.request) break;
    }
  }
}
