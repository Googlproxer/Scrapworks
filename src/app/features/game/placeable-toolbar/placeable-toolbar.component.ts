import { Component, computed, ElementRef, inject, signal } from '@angular/core';
import { GameRuntimeService } from '../game-runtime.service';
import { ITEM_NAMES } from '@content/opening';
import { TOOLBAR_SLOTS } from '@contracts/toolbar';
import type { EquipmentId } from '@contracts/factory';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { injectControlPrompts, type GameplayAction } from '../../controls/control-prompts';
import type { InputName } from '../../controls/binding-labels.service';
import { InputPromptComponent } from '../../controls/input-prompt/input-prompt.component';
import { InventoryAssignments } from '../inventory-slots/inventory-assignments';

@Component({
  imports: [InputPromptComponent, ItemSprite],
  selector: 'app-placeable-toolbar',
  templateUrl: './placeable-toolbar.component.html',
  styleUrl: './placeable-toolbar.component.scss',
  host: { '[class.in-kit]': 'editor !== null' },
})
export class PlaceableToolbarComponent {
  public readonly runtime = inject(GameRuntimeService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly prompts = injectControlPrompts();
  public readonly editor = inject(InventoryAssignments, { optional: true });
  public readonly expanded = signal(false);
  public readonly names = ITEM_NAMES;
  public readonly slots = computed(() =>
    Array.from({ length: TOOLBAR_SLOTS }, (_, index) => ({
      index,
      item: this.runtime.toolbar()?.slots[index] ?? null,
    })),
  );
  public readonly shortNames: Readonly<Record<EquipmentId, string>> = {
    'power-connection': 'Power',
    'power-pylon': 'Pylon',
    'solar-panel': 'Solar',
    'wind-turbine': 'Wind',
    recycler: 'Recycle',
    'basic-fabricator': 'Basic',
    'medium-fabricator': 'Medium',
    'advanced-fabricator': 'Advanced',
    'coal-smelter': 'Coal smelter',
    smelter: 'Electric smelter',
    extractor: 'Extract',
    'deep-extractor': 'Deep',
    laboratory: 'Lab',
    conveyor: 'Belt',
    sorter: 'Sorter',
    'item-storage': 'Storage',
    'depot-storage': 'Depot',
    'scrap-buggy': 'Buggy',
    'water-pump': 'Pump',
    pipe: 'Pipe',
    'pipe-junction': 'Junction',
    'water-treatment': 'Filter',
    'water-tank': 'Tank',
    'water-return': 'Return',
    'canning-station': 'Canning',
    nursery: 'Nursery',
    greenhouse: 'Plants',
    'heated-greenhouse': 'Heated plants',
    glasshouse: 'Glasshouse',
    battery: 'Battery',
    'coal-generator': 'Coal',
    'air-scrubber': 'Air',
  };
  public readonly active = computed(() => this.runtime.toolbar()?.active ?? 0);
  public readonly selectedSlot = computed(() => {
    const source = this.editor?.selection();
    return source?.kind === 'toolbar' ? source.slot : this.active();
  });
  public readonly suggestedSlot = computed(() => {
    const source = this.editor?.selection();
    if (source?.kind !== 'bag' || source.item === 'prybar') return -1;
    return this.slots().find((slot) => !slot.item)?.index ?? this.active();
  });

  /** Why the current placement is refused, shown inline in the reserved caption. */
  public readonly placementRejection = computed(() => {
    const feedback = this.runtime.placementFeedback();
    return feedback && !feedback.valid ? this.runtime.placementLabel() : null;
  });

  /** Whether placing the held pylon also wires it to the line. */
  public readonly pylonNote = computed(() => {
    const pylon = this.runtime.placementFeedback()?.pylon;
    if (!pylon) return '';
    return pylon === 'joins'
      ? 'joins the nearest pylon'
      : 'carry a power connection to join the nearest pylon';
  });

  public amount(item: string): number {
    return this.runtime.world()?.inventory[item] ?? 0;
  }

  /** Slots have number keys; a controller steps through them instead. */
  public slotShortcut(index: number): string {
    return this.prompts.controller()
      ? `${this.label('previousSlot')} / ${this.label('nextSlot')}`
      : this.label(`slot${index + 1}` as GameplayAction);
  }

  protected inputs(action: GameplayAction): readonly InputName[] {
    return this.prompts.gameplayInputs(action);
  }

  public label(action: GameplayAction): string {
    return this.prompts.gameplay(action);
  }

  public activate(slot: number): void {
    if (this.editor) {
      if (!this.editor.activate({ kind: 'toolbar', slot }))
        this.runtime.selectPlaceable(slot, false);
    } else this.runtime.selectPlaceable(slot);
  }

  public key(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-slot]');
    const current = focused ? Number(focused.dataset['slot']) : this.active();
    const slot =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? TOOLBAR_SLOTS - 1
          : (current + (event.key === 'ArrowRight' ? 1 : TOOLBAR_SLOTS - 1)) % TOOLBAR_SLOTS;
    if (!this.editor) this.runtime.selectPlaceable(slot, false);
    this.element.nativeElement.querySelector<HTMLElement>(`[data-slot="${slot}"]`)?.focus();
  }
}
