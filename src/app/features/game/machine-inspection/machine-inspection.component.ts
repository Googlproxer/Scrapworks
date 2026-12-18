import { Component, computed, signal, linkedSignal, viewChild, ElementRef } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { canFabricate } from '@content/first-factory';
import { FACTORY_SETTINGS, RECYCLER_OUTCOMES, isMachineKind } from '@content/factory';
import { hasPowerTerminal } from '@content/machinery-spatial';
import { machineMaterials } from '@content/machine-materials';
import type { FactoryCommand } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import { OpeningPanel } from '../field-kit/opening-panel';
import { TransportPanelComponent } from '../field-kit/transport-panel/transport-panel.component';
import { UtilityInspectionComponent } from './utility-inspection/utility-inspection.component';
import { inventorySpace } from '../inventory-slots/inventory-slot-capacity';
import { MachineBufferTransferComponent } from './machine-buffer-transfer/machine-buffer-transfer.component';
import { HandcraftExitWarningComponent } from '../handcraft-exit-warning/handcraft-exit-warning.component';
import { InspectionStatusComponent } from './inspection-status/inspection-status.component';
import { inspectorLayout } from './inspector-layout';
import { QuantityControl } from '@app/shared/quantity-control/quantity-control';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { RecipePreview } from '../recipe-preview/recipe-preview';
import { RecipeBrowser } from '../field-kit/recipe-browser/recipe-browser';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

interface TransferTarget {
  readonly value: string;
  readonly label: string;
  readonly action: string;
  readonly buffer: 'input' | 'output';
  readonly direction: 'load' | 'unload';
  readonly item: string;
}

@Component({
  host: {
    class: 'sw-shell sw-dialog',
    '[class.with-item-buffers]': 'hasBuffers()',
    '[class.sw-side-panel]': 'sidePanel()',
  },
  imports: [
    ItemSprite,
    InspectionStatusComponent,
    NgTemplateOutlet,
    TransportPanelComponent,
    UtilityInspectionComponent,
    MachineBufferTransferComponent,
    HandcraftExitWarningComponent,
    QuantityControl,
    HelpHint,
    RecipePreview,
    RecipeBrowser,
  ],
  selector: 'app-machine-inspection',
  styleUrl: './machine-inspection.component.scss',
  templateUrl: './machine-inspection.component.html',
})
export class MachineInspectionComponent extends OpeningPanel {
  public readonly settings = FACTORY_SETTINGS;
  public readonly count = signal(1);
  public readonly requestLimit = Number.MAX_SAFE_INTEGER;
  public readonly quantityValid = signal(true);
  public readonly world = this.runtime.world;
  public readonly selected = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.selectedId() && (detail.entity.machine || detail.entity.transport)
      ? detail.entity
      : null;
  });
  public readonly selectedId = this.runtime.machineInspectionId;
  /** Simple equipment docks to the side so the world stays visible; machines keep the frame. */
  public readonly sidePanel = computed(() => {
    const id = this.selectedId();
    const kind = this.world()?.buildings.find((building) => building.id === id)?.buildingId;
    return inspectorLayout(kind) === 'side';
  });
  public readonly warningOpen = computed(() => this.runtime.workExitWarning?.() ?? false);

  public close(): void {
    this.runtime.closeMachineInspection();
  }

  public readonly bagMaterials = computed(() => this.buffer(this.opening()?.bag.slots ?? []));
  public readonly hasBuffers = computed(() => {
    const machine = this.selected()?.machine;
    return !!(machine?.input.slots.length || machine?.output.slots.length);
  });
  public readonly showsWiring = computed(() => {
    const kind = this.machineKind();
    return !!kind && hasPowerTerminal(kind);
  });
  public readonly loadMaterials = computed(() => {
    if (this.isStorage()) return this.bagMaterials();
    const stock = new Map(this.bagMaterials().map((entry) => [entry.item, entry.quantity]));
    return this.acceptedMaterials().input.map((item) => ({ item, quantity: stock.get(item) ?? 0 }));
  });
  public readonly hasValidTransferQuantity = computed(() => {
    const requested = this.count();
    return this.quantityValid() && Number.isSafeInteger(requested) && requested > 0;
  });
  public readonly canLoadMaterials = computed(
    () =>
      !!this.selected()?.machine?.input.slots.length &&
      (this.isStorage() || this.loadMaterials().length > 0),
  );
  public readonly selectedTarget = computed(
    () => this.transferTargets().find((target) => target.value === this.maxFor()) ?? null,
  );
  public readonly selectedMaximum = computed(() => {
    const target = this.selectedTarget();
    return target ? this.transferMaximum(target.buffer, target.direction, target.item) : 0;
  });
  public readonly canTransfer = computed(
    () => this.hasValidTransferQuantity() && this.count() <= this.selectedMaximum(),
  );
  private readonly machineKind = computed(() => this.selected()?.building?.buildingId);
  public readonly isStorage = computed(() => this.machineKind() === 'item-storage');
  public readonly isLaboratory = computed(() => this.machineKind() === 'laboratory');
  /** Rules for one kind of machine, behind its ? help rather than always on screen. */
  public readonly kindHelp = computed(() => {
    switch (this.machineKind()) {
      case 'recycler':
        return 'Eight scrap per batch. Random plates/wire with scrap remainder; both refined materials within three batches. Returned scrap is not new production.';
      case 'laboratory':
        return 'One shared research queue. This lab uses its own complete bundles at up to 4× field speed. Inputs: four slots. Queue edits retain technology progress.';
      case 'extractor':
        return 'Extracts from the deposit under it with available power. No input materials are needed.';
      default:
        return '';
    }
  });
  public readonly recoveryHelp = computed(() =>
    this.hasBuffers()
      ? 'Recovers embodied scrap and intact contents. All returns must fit your bag; otherwise the machine, work and wires stay in place.'
      : 'Recovers embodied scrap if it fits in your bag.',
  );
  /** Wires on this machine, named by what is on the other end. */
  public readonly wires = computed(() => {
    const id = this.selected()?.id;
    if (!id) return [];
    const kinds = new Map(this.world()?.buildings.map((b) => [b.id, b.buildingId]) ?? []);
    return (this.world()?.factory?.connections ?? [])
      .filter((wire) => wire.from === id || wire.to === id)
      .map((wire) => {
        const kind = kinds.get(wire.from === id ? wire.to : wire.from);
        return {
          id: wire.id,
          kind: kind ?? 'power-connection',
          name: kind ? this.name(kind) : 'Removed equipment',
        };
      });
  });
  public readonly cycleLabel = computed(() => {
    const job = this.selected()?.machine?.job;
    if (!job) return 'Idle';
    return job.remaining > 0 ? `${this.seconds(job.remaining)} s left` : 'Done';
  });

  public bufferLabel(buffer: string): string {
    return this.isStorage() && buffer === 'input' ? 'storage' : buffer;
  }

  public readonly selectedRecipe = computed(() =>
    this.recipes.find((r) => r.id === this.selected()?.machine?.recipe),
  );
  public readonly inputStock = computed(() =>
    Object.fromEntries(
      this.buffer(this.selected()?.machine?.input.slots ?? []).map(({ item, quantity }) => [
        item,
        quantity,
      ]),
    ),
  );
  private readonly recipeContext = computed(
    () => ({
      id: this.selected()?.id,
      recipe: this.selected()?.machine?.recipe ?? '',
    }),
    { equal: (a, b) => a.id === b.id && a.recipe === b.recipe },
  );
  private readonly recipeHeading = viewChild<ElementRef<HTMLElement>>('recipeHeading');
  public readonly recipePickerOpen = linkedSignal({
    source: this.recipeContext,
    computation: ({ recipe }) => !recipe,
  });
  public readonly acceptedMaterials = computed(() => {
    const kind = this.machineKind();
    return isMachineKind(kind)
      ? machineMaterials(kind, this.selectedRecipe()?.id ?? null, this.catalogue())
      : { input: [], output: [] };
  });
  public readonly emptyWork = { inputs: [], outputs: [] };
  public readonly workProgress = computed(() => {
    const job = this.selected()?.machine?.job;
    if (!job) return 0;
    const seconds =
      job.recipe === 'extract-scrap'
        ? this.settings.extractionSeconds
        : job.recipe === 'recycle-scrap'
          ? this.settings.recyclerSeconds
          : this.catalogue().content.recipes[job.recipe]?.seconds;
    return seconds ? Math.min(1, Math.max(0, 1 - job.remaining / seconds)) : 0;
  });
  public readonly labResearch = computed(() => {
    if (this.machineKind() !== 'laboratory') return null;
    const opening = this.opening();
    const technology = this.technologies.find(
      (entry) => entry.id === opening?.state.researchQueue[0],
    );
    return technology
      ? {
          name: technology.name,
          work: opening?.ledgers[technology.id]?.work ?? 0,
          total: technology.seconds,
        }
      : null;
  });
  /** Invisible alternatives reserve the actual wrapped height, including every recycler result. */
  public readonly workExamples = computed(() => {
    const kind = this.machineKind();
    if (kind === 'recycler')
      return RECYCLER_OUTCOMES.map((outputs) => ({
        inputs: [{ item: 'scrap', quantity: this.settings.recyclerInput }],
        outputs,
      }));
    if (kind === 'extractor')
      return [
        {
          inputs: [],
          outputs: [
            {
              item:
                this.world()?.deposits.find((d) => d.id === this.selected()?.machine?.deposit)
                  ?.kind ?? 'scrap',
              quantity: this.settings.extractionQuantity,
            },
          ],
        },
      ];
    const recipe = this.selectedRecipe();
    return recipe ? [{ inputs: recipe.inputs, outputs: recipe.outputs }] : [];
  });
  public readonly bufferItems = computed(() => {
    const machine = this.selected()?.machine;

    const unique = (items: readonly string[]) => [...new Set(items)].sort();

    return {
      input: unique([
        ...(this.isStorage() ? [] : this.acceptedMaterials().input),
        ...this.buffer(machine?.input.slots ?? []).map((s) => s.item),
      ]),
      output: unique([
        ...this.acceptedMaterials().output,
        ...this.buffer(machine?.output.slots ?? []).map((s) => s.item),
      ]),
    };
  });
  /** Every exact transfer this machine allows: load each accepted material, collect each stack. */
  public readonly transferTargets = computed(() => {
    const machine = this.selected()?.machine;
    const targets: TransferTarget[] = this.canLoadMaterials()
      ? this.loadMaterials().map(({ item, quantity }) => ({
          value: `load:${item}`,
          label: `${this.isStorage() ? 'Store' : 'Load'} ${this.name(item)} · ${quantity} in bag`,
          action: `${this.isStorage() ? 'Store' : 'Load'} ${this.name(item)}`,
          buffer: 'input' as const,
          direction: 'load' as const,
          item,
        }))
      : [];
    for (const buffer of ['input', 'output'] as const) {
      if (!machine?.[buffer].slots.length) continue;
      for (const item of this.bufferItems()[buffer]) {
        const action = `Collect ${this.name(item)} from ${this.bufferLabel(buffer)}`;
        targets.push({
          value: `${buffer}:${item}`,
          label: action,
          action,
          buffer,
          direction: 'unload',
          item,
        });
      }
    }
    return targets;
  });
  public readonly maxFor = linkedSignal<readonly TransferTarget[], string>({
    source: this.transferTargets,
    computation: (targets, previous) =>
      targets.find((target) => target.value === previous?.value)?.value ?? targets[0]?.value ?? '',
  });
  public readonly eligibleRecipes = computed(() => {
    const kind = this.selected()?.building?.buildingId;
    const tier =
      kind === 'basic-fabricator' ? 'basic' : kind === 'medium-fabricator' ? 'medium' : null;
    return tier
      ? this.recipes.filter((r) => canFabricate(r, tier, this.world()?.research ?? []))
      : [];
  });
  public readonly lastRequest = signal('');

  public send(command: FactoryCommand): void {
    this.runtime.requestWorkExit(() => {
      const submitted = this.runtime.command(command);
      this.lastRequest.set(
        submitted.status === 'queued'
          ? 'Request queued; completion or rejection appears in notifications.'
          : 'Factory controls are unavailable while the game is suspended.',
      );
    });
  }

  public buffer(slots: readonly (Readonly<ItemStack> | null)[]): readonly Readonly<ItemStack>[] {
    const counts = new Map<string, number>();
    for (const slot of slots)
      if (slot) counts.set(slot.item, (counts.get(slot.item) ?? 0) + slot.quantity);
    return [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([item, quantity]) => ({ item, quantity }));
  }

  public stock(slots: readonly (Readonly<ItemStack> | null)[], item: string): number {
    return slots.reduce((sum, slot) => sum + (slot?.item === item ? slot.quantity : 0), 0);
  }

  public transferMaximum(
    buffer: 'input' | 'output',
    direction: 'load' | 'unload',
    item: string,
  ): number {
    const machine = this.selected()?.machine;
    const bag = this.opening()?.bag.slots;
    const definition = this.catalogue().content.items[item];
    if (!machine || !bag || !definition) return 0;
    if (
      direction === 'load' &&
      (buffer !== 'input' || !this.acceptedMaterials().input.includes(item))
    )
      return 0;
    const source = direction === 'load' ? bag : machine[buffer].slots;
    const destination = direction === 'load' ? machine[buffer].slots : bag;
    const space = inventorySpace(destination, item, definition.stackLimit);
    return Math.min(this.stock(source, item), space);
  }

  public configure(enabled: boolean, recipe: string | null): void {
    const target = this.selectedId();
    if (target) this.send({ type: 'factory-configure', target, enabled, recipe });
  }

  public chooseRecipe(id: string): void {
    const machine = this.selected()?.machine;
    if (!machine || machine.job || !this.eligibleRecipes().some((recipe) => recipe.id === id))
      return;
    this.recipeHeading()?.nativeElement.focus();
    if (machine.recipe === id) this.recipePickerOpen.set(false);
    else this.configure(machine.enabled, id);
  }

  public transferSelected(): void {
    const target = this.selectedTarget();
    const id = this.selectedId();
    if (!target || !id || !this.canTransfer()) return;
    this.send({
      type: 'factory-transfer',
      target: id,
      buffer: target.buffer,
      direction: target.direction,
      item: target.item,
      quantity: this.count(),
    });
  }
}
