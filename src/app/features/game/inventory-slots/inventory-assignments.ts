import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { isPlaceable } from '@content/factory';
import type { OpeningCommand } from '@contracts/opening';
import type { CommandSubmission } from '@contracts/session-event';
import { GameRuntimeService } from '../game-runtime.service';

/** The two equipment sockets under the bag. */
export type EquipSlot = 'tool' | 'minifab';

type Source =
  | { kind: 'bag'; item: string }
  | { kind: 'toolbar'; slot: number }
  | { kind: 'equipped'; slot: EquipSlot };

type Target =
  { kind: 'toolbar'; slot: number } | { kind: EquipSlot } | { kind: 'clear' } | { kind: 'bag' };

const EQUIPPABLE: Readonly<Record<EquipSlot, string>> = { tool: 'prybar', minifab: 'minifab' };

type Pending = Extract<CommandSubmission, { status: 'queued' }> & { requireEmpty: boolean };

@Injectable()
export class InventoryAssignments {
  private readonly runtime = inject(GameRuntimeService);
  private readonly selected = signal<Source | null>(null);
  private readonly dragged = signal<Source | null>(null);
  private readonly pending = signal<Pending | null>(null);
  public readonly selection = this.selected.asReadonly();
  public readonly dragging = this.dragged.asReadonly();
  public readonly notice = signal('');

  public constructor() {
    effect(() => {
      this.runtime.restoreRevision?.();
      if (!this.runtime.fieldKitOpen()) this.cancel();
      this.pending.set(null);
    });
    this.runtime.events$
      ?.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ event, generation }) => {
        const pending = this.pending();
        if (
          !pending ||
          pending.generation !== generation ||
          event.kind !== 'command-result' ||
          event.acknowledgement.sequence !== pending.sequence
        )
          return;
        this.pending.set(null);
        const result = event.acknowledgement.result;
        if (result === 'cancelled') this.notice.set('Assignment cancelled.');
        else if (result.accepted) this.notice.set('Assignment updated.');
        else if (result.reason === 'capacity')
          this.notice.set(
            pending.requireEmpty
              ? 'That toolbar slot is now occupied. Assign the item again to use another.'
              : 'Make room in the bag for the equipped tool.',
          );
        else if (result.reason === 'busy')
          this.notice.set('Finish handcrafting before changing tools.');
        else
          this.notice.set('Assignment could not be updated. Check the item is still in the bag.');
      });
  }

  public chooseItem(item: string, quick = false): void {
    if (!this.isAssignable(item)) return;
    if (quick && isPlaceable(item)) {
      if (this.pending()) return;
      const slot = this.runtime.toolbar()?.slots.indexOf(null) ?? -1;
      if (slot < 0) {
        this.notice.set('The toolbar is full. Clear a slot to assign this item.');
        return;
      }
      this.submit({ type: 'toolbar-assign', slot, item, requireEmpty: true });
      return;
    }
    this.selected.set({ kind: 'bag', item });
    this.notice.set(
      item === 'prybar'
        ? 'Select the tool slot to equip.'
        : item === 'minifab'
          ? 'Select the MiniFab slot to equip.'
          : 'Select a toolbar slot to assign.',
    );
  }

  public chooseSlot(slot: number): void {
    if (!this.runtime.toolbar()?.slots[slot]) return;
    this.selected.set({ kind: 'toolbar', slot });
    this.notice.set('Select another toolbar slot to swap, or clear this assignment.');
  }

  public isAssignable(item: string): boolean {
    return item === 'prybar' || item === 'minifab' || isPlaceable(item);
  }

  public start(event: DragEvent, source: Source): void {
    if (!event.dataTransfer || this.pending()) {
      event.preventDefault();
      return;
    }
    this.selected.set(null);
    this.dragged.set(source);
    event.dataTransfer.effectAllowed = 'move';
    // A local token allows native drag previews without accepting external drag payloads.
    event.dataTransfer.setData('application/x-scrapworks-assignment', '');
  }

  public dragOver(event: DragEvent, target: Target): void {
    if (!this.accepts(this.dragged(), target)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }

  public drop(event: DragEvent, target: Target): void {
    const source = this.dragged();
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    this.dragged.set(null);
    if (this.accepts(source, target)) this.apply(source, target);
    else this.notice.set('That slot cannot accept this assignment.');
  }

  public endDrag(): void {
    this.dragged.set(null);
  }

  public targetAvailable(target: Target): boolean {
    return this.accepts(this.dragged() ?? this.selected(), target);
  }

  public activate(target: Target): boolean {
    const source = this.selected();
    if (!source) return false;
    if (this.accepts(source, target)) this.apply(source, target);
    else this.notice.set('That slot cannot accept this assignment.');
    return true;
  }

  public clear(slot: number): void {
    const source = this.selected();
    this.apply(source?.kind === 'toolbar' ? source : { kind: 'toolbar', slot }, { kind: 'clear' });
  }

  /** Return an equipped item to the bag. */
  public unequip(slot: EquipSlot): void {
    this.submit({ type: 'unequip', item: EQUIPPABLE[slot] });
  }

  public cancel(): void {
    this.selected.set(null);
    this.dragged.set(null);
    this.notice.set('');
  }

  private accepts(source: Source | null, target: Target): boolean {
    if (!source || this.pending()) return false;
    if (target.kind === 'tool' || target.kind === 'minifab')
      return source.kind === 'bag' && source.item === EQUIPPABLE[target.kind];
    if (target.kind === 'bag') return source.kind === 'equipped';
    if (target.kind === 'clear') return source.kind === 'toolbar';
    if (source.kind === 'equipped') return false;
    if (target.kind !== 'toolbar') return false;
    return source.kind === 'toolbar' ? source.slot !== target.slot : isPlaceable(source.item);
  }

  private apply(source: Source, target: Target): void {
    if (source.kind === 'toolbar') {
      if (target.kind === 'toolbar')
        this.submit({ type: 'toolbar-swap', from: source.slot, to: target.slot });
      else if (target.kind === 'clear')
        this.submit({ type: 'toolbar-assign', slot: source.slot, item: null });
    } else if (source.kind === 'equipped') {
      if (target.kind === 'bag') this.unequip(source.slot);
    } else if (target.kind === 'tool' || target.kind === 'minifab') {
      this.submit({ type: 'equip', item: EQUIPPABLE[target.kind] });
    } else if (target.kind === 'toolbar' && isPlaceable(source.item)) {
      this.submit({ type: 'toolbar-assign', slot: target.slot, item: source.item });
    }
  }

  private submit(command: OpeningCommand): void {
    if (this.pending()) return;
    const result = this.runtime.command(command);
    this.cancel();
    if (result?.status === 'queued') {
      this.pending.set({
        ...result,
        requireEmpty: command.type === 'toolbar-assign' && command.requireEmpty === true,
      });
      this.notice.set('Updating assignment…');
    } else this.notice.set('Assignments are unavailable while the game is suspended.');
  }
}
