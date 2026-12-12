import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Inspection, ItemStack } from '@contracts/simulation';
import type { CommandSubmission } from '@contracts/session-event';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { InventorySlotsComponent } from '../../inventory-slots/inventory-slots.component';
import { inventorySpace } from '../../inventory-slots/inventory-slot-capacity';

type Inventory = 'bag' | 'input' | 'output';
type Destination = Exclude<Inventory, 'output'>;
type StackSource = Readonly<ItemStack> & { inventory: Inventory; index: number };

const dragType = 'application/x-scrapworks-machine-stack';
const emptySlots: readonly null[] = [];

@Component({
  selector: 'app-machine-buffer-transfer',
  imports: [InventorySlotsComponent],
  host: { class: 'local-buffers' },
  templateUrl: './machine-buffer-transfer.component.html',
  styleUrl: './machine-buffer-transfer.component.scss',
})
export class MachineBufferTransferComponent extends OpeningPanel {
  public readonly target = input.required<string>();
  public readonly machine = input.required<NonNullable<Inspection['entity']['machine']>>();
  public readonly acceptedItems = input.required<readonly string[]>();
  public readonly inputLabel = input('Input');
  public readonly requestStatus = output<string>();
  public readonly collectOutput = output<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly context = computed(
    () => ({
      target: this.target(),
      generation: this.runtime.world()?.worldGeneration,
      restore: this.runtime.restoreRevision?.(),
    }),
    {
      equal: (a, b) =>
        a.target === b.target && a.generation === b.generation && a.restore === b.restore,
    },
  );
  private readonly selected = linkedSignal({
    source: this.context,
    computation: (): StackSource | null => null,
  });
  private readonly dragged = linkedSignal({
    source: this.context,
    computation: (): StackSource | null => null,
  });
  private pending?: Extract<CommandSubmission, { status: 'queued' }>;

  public readonly bag = computed(() => this.opening()?.bag.slots ?? emptySlots);
  public readonly buffers = computed(() =>
    (['input', 'output'] as const).filter((buffer) => this.machine()[buffer].slots.length > 0),
  );
  public readonly hasOutput = computed(() => this.machine().output.slots.some(Boolean));
  public readonly active = computed(() => this.dragged() ?? this.selected());
  public readonly move = computed(() => {
    const source = this.active();
    return source ? this.offer(source) : null;
  });

  public constructor() {
    super();
    this.runtime.events$
      ?.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ event, generation }) => {
        if (
          !this.pending ||
          generation !== this.pending.generation ||
          event.kind !== 'command-result' ||
          event.acknowledgement.sequence !== this.pending.sequence
        )
          return;
        this.pending = undefined;
        const { result } = event.acknowledgement;
        if (result === 'cancelled') this.requestStatus.emit('Transfer cancelled.');
        else if (result.accepted) this.requestStatus.emit('Transfer complete.');
        else
          this.requestStatus.emit(
            'Transfer could not be completed. Check the stack and destination.',
          );
      });
  }

  public select(inventory: Inventory, index: number): void {
    const selected = this.selected();
    this.selected.set(
      selected?.inventory === inventory && selected.index === index
        ? null
        : this.readSource(inventory, index),
    );
  }

  public selectedSlot(inventory: Inventory): number | null {
    const source = this.active();
    return source?.inventory === inventory && this.liveQuantity(source) ? source.index : null;
  }

  public startDrag(
    { event, index }: { event: DragEvent; index: number },
    inventory: Inventory,
  ): void {
    const source = this.readSource(inventory, index);
    if (!event.dataTransfer || !source) {
      event.preventDefault();
      return;
    }
    this.selected.set(null);
    this.dragged.set(source);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(dragType, '');
  }

  public endDrag(): void {
    this.dragged.set(null);
  }

  public dragOver(event: DragEvent, destination: Destination): void {
    const move = this.move();
    if (
      !event.dataTransfer?.types.includes(dragType) ||
      !this.dragged() ||
      move?.destination !== destination ||
      !move.quantity
    )
      return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }

  public drop(event: DragEvent, destination: Destination): void {
    const source = this.dragged();
    if (!source || !event.dataTransfer?.types.includes(dragType)) return;
    event.preventDefault();
    event.stopPropagation();
    this.endDrag();
    if (this.offer(source).destination === destination) this.submit(source);
  }

  public moveSelected(): void {
    const source = this.selected();
    if (!source) return;
    this.selected.set(null);
    this.submit(source);
  }

  public quickTransfer(inventory: Inventory, index: number): void {
    const source = this.readSource(inventory, index);
    if (!source) return;
    this.selected.set(null);
    this.submit(source);
  }

  private slots(inventory: Inventory): readonly (Readonly<ItemStack> | null)[] {
    return inventory === 'bag' ? this.bag() : this.machine()[inventory].slots;
  }

  private readSource(inventory: Inventory, index: number): StackSource | null {
    const stack = this.slots(inventory)[index];
    if (!stack || (inventory === 'bag' && !this.acceptedItems().includes(stack.item))) return null;
    return { ...stack, index, inventory };
  }

  private liveQuantity(source: StackSource): number {
    const live = this.readSource(source.inventory, source.index);
    return live?.item === source.item ? Math.min(source.quantity, live.quantity) : 0;
  }

  private offer(source: StackSource): { destination: Destination; quantity: number } {
    const destination = source.inventory === 'bag' ? 'input' : 'bag';
    const limit = this.catalogue().content.items[source.item]?.stackLimit ?? 0;
    return {
      destination,
      quantity: Math.min(
        this.liveQuantity(source),
        inventorySpace(this.slots(destination), source.item, limit),
      ),
    };
  }

  private submit(source: StackSource): void {
    const { quantity } = this.offer(source);
    if (!quantity) {
      this.requestStatus.emit('The stack or destination has no room for this transfer.');
      return;
    }
    const context = this.context();
    const recipe = this.machine().recipe;
    this.runtime.requestWorkExit(() => {
      if (
        this.destroyRef.destroyed ||
        this.context() !== context ||
        this.runtime.machineInspectionId() !== context.target
      )
        return;
      // Inspect the runtime snapshots here. Child inputs may still hold the previous render.
      const detail = this.runtime.inspection();
      const live = detail?.id === context.target ? detail.entity.machine : undefined;
      const bag = this.bag();
      const loading = source.inventory === 'bag';
      const buffer = source.inventory === 'bag' ? 'input' : source.inventory;
      const from = loading ? bag : live?.[buffer].slots;
      const to = loading ? live?.input.slots : bag;
      const stack = from?.[source.index];
      const limit = this.catalogue().content.items[source.item]?.stackLimit ?? 0;
      if (
        !live ||
        !to ||
        stack?.item !== source.item ||
        stack.quantity < quantity ||
        inventorySpace(to, source.item, limit) < quantity ||
        (loading && live.recipe !== recipe)
      ) {
        this.requestStatus.emit(
          'The stack or destination changed. Select the stack and try again.',
        );
        return;
      }
      const result = this.runtime.command({
        type: 'factory-transfer',
        target: context.target,
        buffer,
        direction: loading ? 'load' : 'unload',
        item: source.item,
        quantity,
        sourceSlot: source.index,
      });
      this.pending = result.status === 'queued' ? result : undefined;
      this.requestStatus.emit(
        result.status === 'queued'
          ? 'Transfer queued.'
          : 'Transfers are unavailable while the game is suspended.',
      );
    });
  }
}
