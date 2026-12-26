import {
  Component,
  DOCUMENT,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { ITEM_NAMES } from '@content/opening';
import type { ItemStack } from '@contracts/simulation';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { injectControlPrompts } from '../../controls/control-prompts';
import { InventoryAssignments } from './inventory-assignments';

@Component({
  imports: [ItemSprite],
  selector: 'app-inventory-slots',
  templateUrl: './inventory-slots.component.html',
  styleUrl: './inventory-slots.component.scss',
})
export class InventorySlotsComponent {
  public readonly slots = input.required<readonly (Readonly<ItemStack> | null)[]>();
  public readonly label = input.required<string>();
  public readonly interactive = input(false);
  public readonly transferSource = input(false);
  /** Stacks stay readable but cannot be moved, for example from too far away. */
  public readonly transferLocked = input(false);
  public readonly acceptedTransferItems = input<readonly string[] | null>(null);
  /** Moves a stack: Shift-click, or Enter / Space from the keyboard, which cannot drag. */
  public readonly transferQuick = output<number>();
  public readonly transferStart = output<{ event: DragEvent; index: number }>();
  public readonly transferEnd = output<void>();
  public readonly editor = inject(InventoryAssignments, { optional: true });
  private readonly prompts = injectControlPrompts();
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  /** The input that quickly moves or assigns a stack on the device in use. */
  protected readonly quickInput = computed(() =>
    this.prompts.controller()
      ? `${this.prompts.ui('quickModifier')} + ${this.prompts.ui('submit')}`
      : 'Shift-click',
  );

  protected readonly moveHint = computed(() =>
    this.prompts.controller()
      ? `Press ${this.prompts.ui('submit')} to move this stack`
      : 'Press Enter, Shift-click or drag to move this stack',
  );

  public readonly described = signal<Readonly<ItemStack> | null>(null);

  public canSelectTransfer(item: string): boolean {
    const allowed = this.acceptedTransferItems();
    return this.transferSource() && (allowed === null || allowed.includes(item));
  }

  public clickTransfer(event: MouseEvent, index: number): void {
    if (this.transferLocked()) return;
    // A keyboard activation reports no pointer clicks (detail 0); a plain mouse click does nothing.
    if (event.shiftKey || event.detail === 0) this.transferQuick.emit(index);
  }

  /** Pick up an assignment. A controller cannot drag, so its focus goes to the first place it fits. */
  protected choose(
    assignments: InventoryAssignments,
    stack: Readonly<ItemStack>,
    quick: boolean,
  ): void {
    assignments.chooseItem(stack.item, quick);
    this.described.set(stack);
    if (!this.prompts.controller() || !assignments.selection()) return;
    afterNextRender(
      () => {
        const fits = 'button.drop-target';
        (
          this.document.querySelector<HTMLElement>(fits + '[data-suggested-slot]') ??
          this.document.querySelector<HTMLElement>(fits)
        )?.focus();
      },
      { injector: this.injector },
    );
  }

  public selected(item: string): boolean {
    const source = this.editor?.selection();
    return source?.kind === 'bag' && source.item === item;
  }

  public purpose(item: string): string {
    const submit = this.prompts.controller() && this.prompts.ui('submit');

    const equip = (slot: string) =>
      submit
        ? `Press ${submit} to go to the ${slot} slot, and again to equip.`
        : `Drag it to the ${slot} slot to equip.`;

    if (item === 'prybar') return 'Equippable tool. ' + equip('tool');
    if (item === 'minifab') return 'Equippable MiniFab. ' + equip('MiniFab');
    return this.editor?.isAssignable(item)
      ? `${this.quickInput()} to assign to the first empty toolbar slot`
      : 'Bag material';
  }

  public name(item: string): string {
    return ITEM_NAMES[item] ?? item;
  }
}
