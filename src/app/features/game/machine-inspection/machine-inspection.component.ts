import {
  Component,
  computed,
  signal,
  effect,
  untracked,
  linkedSignal,
  viewChild,
  ElementRef,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { form, FormField } from '@angular/forms/signals';
import { canFabricate } from '@content/first-factory';
import { FACTORY_SETTINGS, MACHINES, RECYCLER_OUTCOMES, isMachineKind } from '@content/factory';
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
import { MACHINE_ADVICE, MACHINE_STATUS, machineAdvice } from '../field-kit/machine-advice';
import { QuantityControl } from '@app/shared/quantity-control/quantity-control';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { RecipePreview } from '../recipe-preview/recipe-preview';
import { RecipeBrowser } from '../field-kit/recipe-browser/recipe-browser';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

@Component({
  host: { class: 'sw-shell sw-dialog', '[class.with-item-buffers]': 'hasBuffers()' },
  imports: [
    ItemSprite,
    FormField,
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
  public readonly adviceExamples = Object.values(MACHINE_ADVICE);
  public readonly machineStatus = MACHINE_STATUS;
  public readonly nextAction = computed(() => machineAdvice(this.selected(), this.runtime.world()));

  public constructor() {
    super();
    effect(() => {
      const inputs = this.isStorage()
        ? this.loadMaterials().map((entry) => entry.item)
        : this.acceptedMaterials().input;
      untracked(() => {
        if (!inputs.includes(this.model().item))
          this.model.update((m) => ({ ...m, item: inputs[0] ?? '' }));
      });
    });
  }

  public readonly settings = FACTORY_SETTINGS;
  public readonly model = signal({
    item: 'scrap',
  });
  public readonly fields = form(this.model);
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
  public readonly warningOpen = computed(() => this.runtime.workExitWarning?.() ?? false);

  public close(): void {
    this.runtime.closeMachineInspection();
  }

  public readonly bagMaterials = computed(() => this.buffer(this.opening()?.bag.slots ?? []));
  public readonly hasBuffers = computed(() => {
    const machine = this.selected()?.machine;
    return !!(machine?.input.slots.length || machine?.output.slots.length);
  });
  public readonly showsPowerDemand = computed(() => {
    const kind = this.machineKind();
    return isMachineKind(kind) && MACHINES[kind].watts > 0;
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
  public readonly canLoadInput = computed(() => {
    return (
      this.hasValidTransferQuantity() &&
      this.count() <= this.transferMaximum('input', 'load', this.model().item)
    );
  });
  public readonly canLoadMaterials = computed(
    () =>
      !!this.selected()?.machine?.input.slots.length &&
      (this.isStorage() || this.loadMaterials().length > 0),
  );
  public readonly selectedMaximum = computed(() => {
    const target = this.maxFor();
    if (!target) return 0;
    if (target === 'load') return this.transferMaximum('input', 'load', this.model().item);
    const [buffer, item] = target.split(':');
    return this.transferMaximum(buffer === 'input' ? 'input' : 'output', 'unload', item ?? '');
  });
  private readonly machineKind = computed(() => this.selected()?.building?.buildingId);
  public readonly isStorage = computed(() => this.machineKind() === 'item-storage');
  public readonly loadLabel = computed(() =>
    this.isStorage() ? 'Store from bag' : 'Load input from bag',
  );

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
  /** Reserve all supported layouts invisibly; these are not the permitted loading choices. */
  public readonly bufferLayoutItems = computed(() => {
    const kind = this.machineKind();

    const unique = (items: readonly string[]) => [...new Set(items)].sort();

    if (kind === 'recycler')
      return {
        input: ['scrap'],
        output: unique(RECYCLER_OUTCOMES.flatMap((r) => r.map((s) => s.item))),
      };
    if (kind === 'extractor')
      return {
        input: [],
        output: [
          this.world()?.deposits.find((d) => d.id === this.selected()?.machine?.deposit)?.kind ??
            'scrap',
        ],
      };
    if (kind === 'coal-generator') return { input: ['coal'], output: [] };
    if (kind === 'laboratory')
      return {
        input: unique(this.technologies.flatMap((t) => t.costs.map((s) => s.item))),
        output: [],
      };
    const tier =
      kind === 'basic-fabricator' ? 'basic' : kind === 'medium-fabricator' ? 'medium' : null;
    const recipes = tier
      ? this.recipes.filter((r) =>
          canFabricate(
            r,
            tier,
            this.technologies.map((t) => t.id),
          ),
        )
      : [];
    return {
      input: unique(recipes.flatMap((r) => r.inputs.map((s) => s.item))),
      output: unique(recipes.flatMap((r) => r.outputs.map((s) => s.item))),
    };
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
  public readonly transferTargets = computed(() => {
    const machine = this.selected()?.machine;
    const targets = this.canLoadMaterials()
      ? [
          {
            value: 'load',
            label: this.model().item ? `Load ${this.name(this.model().item)}` : this.loadLabel(),
          },
        ]
      : [];
    for (const buffer of ['input', 'output'] as const) {
      if (!machine?.[buffer].slots.length) continue;
      for (const item of this.bufferItems()[buffer]) {
        targets.push({
          value: `${buffer}:${item}`,
          label: `Collect ${this.name(item)} from ${this.bufferLabel(buffer)}`,
        });
      }
    }
    return targets;
  });
  public readonly maxFor = linkedSignal<readonly { value: string; label: string }[], string>({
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

  public transfer(
    buffer: 'input' | 'output',
    direction: 'load' | 'unload',
    item = this.model().item,
  ): void {
    if (
      !this.hasValidTransferQuantity() ||
      this.count() > this.transferMaximum(buffer, direction, item)
    )
      return;
    const target = this.selectedId();
    if (target)
      this.send({
        type: 'factory-transfer',
        target,
        buffer,
        direction,
        item,
        quantity: this.count(),
      });
  }
}
