import { Component, computed, signal, linkedSignal, viewChild, ElementRef } from '@angular/core';
import { canningJob, CANNING_SETTINGS } from '@content/canisters';
import { machineRunsRecipe } from '@content/first-factory';
import { extractionTime, FACTORY_SETTINGS, isMachineKind } from '@content/factory';
import { worksInJobs } from '@content/environment';
import { nurseryRecipe, OPENING_SETTINGS } from '@content/opening';
import { machineMaterials } from '@content/machine-materials';
import { MachineRatesComponent } from './machine-rates/machine-rates.component';
import { ratesText } from './machine-rates/rates-text';
import { isExtractor, isItemStorage, type FactoryCommand } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import { OpeningPanel } from '../field-kit/opening-panel';
import { TransportPanelComponent } from '../field-kit/transport-panel/transport-panel.component';
import { UtilityInspectionComponent } from './utility-inspection/utility-inspection.component';
import { MachineBufferTransferComponent } from './machine-buffer-transfer/machine-buffer-transfer.component';
import { HandcraftExitWarningComponent } from '../handcraft-exit-warning/handcraft-exit-warning.component';
import { InspectionStatusComponent } from './inspection-status/inspection-status.component';
import { VehicleInspectionComponent } from './vehicle-inspection/vehicle-inspection.component';
import { inspectorLayout } from './inspector-layout';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { RecipePreview } from '../recipe-preview/recipe-preview';
import { RecipeBrowser } from '../field-kit/recipe-browser/recipe-browser';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

@Component({
  host: {
    class: 'sw-shell sw-dialog',
    '[class.with-item-buffers]': 'hasBuffers()',
    '[class.sw-side-panel]': 'sidePanel()',
  },
  imports: [
    ItemSprite,
    InspectionStatusComponent,
    MachineRatesComponent,
    VehicleInspectionComponent,
    TransportPanelComponent,
    UtilityInspectionComponent,
    MachineBufferTransferComponent,
    HandcraftExitWarningComponent,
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
  public readonly world = this.runtime.world;
  public readonly selected = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.selectedId() &&
      (detail.entity.machine || detail.entity.transport || detail.entity.vehicle)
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

  /** Item shown in the header: the building, or the vehicle model. */
  public readonly titleItem = computed(() => {
    const entity = this.selected();
    return entity?.building?.buildingId ?? entity?.vehicle?.model ?? null;
  });

  public readonly hasBuffers = computed(() => {
    if (this.selected()?.vehicle) return true;
    const machine = this.selected()?.machine;
    return !!(machine?.input.slots.length || machine?.output.slots.length);
  });
  private readonly machineKind = computed(() => this.selected()?.building?.buildingId);
  public readonly isStorage = computed(() => isItemStorage(this.machineKind()));
  /** Its batches vary, but every five give the same total, so only its rates are worth reading. */
  public readonly isRecycler = computed(() => this.machineKind() === 'recycler');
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
      case 'deep-extractor':
        return 'Works twice as fast as an extractor. It has two outputs, front and back: ore and coal come up faster than one belt can carry, so connect both.';
      case 'canning-station':
        return `Fills empty canisters from its tank and pours full ones into it, ${CANNING_SETTINGS.litres} L at a time. It works on whichever canisters you add. It only takes clean water.`;
      case 'nursery':
        return `Grows one seedling tray in each planter, using ${nurseryRecipe(this.catalogue())?.water} L of clean water. It needs power and only takes clean water.`;
      default:
        return '';
    }
  });
  public readonly cycleState = computed(() => {
    const job = this.selected()?.machine?.job;
    if (!job) return worksInJobs(this.machineKind()) ? 'Waiting' : 'Waiting for materials';
    if (job.recipe === 'fill-canister') return 'Filling a canister';
    if (job.recipe === 'empty-canister') return 'Emptying a canister';
    return job.remaining > 0 ? 'Working' : 'Finished, waiting to unload';
  });
  public readonly cycleLabel = computed(() => {
    const job = this.selected()?.machine?.job;
    if (!job) return 'Idle';
    return job.remaining > 0 ? `${this.seconds(job.remaining)} s left` : '';
  });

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
  public readonly workProgress = computed(() => {
    const job = this.selected()?.machine?.job;
    if (!job) return 0;
    const kind = this.machineKind();
    const seconds = isExtractor(kind)
      ? extractionTime(kind, job.outputs[0].item)
      : job.recipe === 'recycle-scrap'
        ? this.settings.recyclerSeconds
        : (canningJob(job.recipe) ?? this.catalogue().content.recipes[job.recipe])?.seconds;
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
  /** Whether the machine works in batches, which it does not until it has a recipe. */
  public readonly hasCycle = computed(() => {
    const kind = this.machineKind();
    return this.isRecycler() || worksInJobs(kind) || isExtractor(kind) || !!this.selectedRecipe();
  });
  public readonly eligibleRecipes = computed(() => {
    const kind = this.selected()?.building?.buildingId;
    return this.recipes.filter((r) => machineRunsRecipe(kind, r, this.world()?.research ?? []));
  });
  /** Rates for the choices' tooltips, so recipes can be compared before one is chosen. */
  public readonly recipeRates = computed(() =>
    Object.fromEntries(
      this.eligibleRecipes().map((recipe) => [recipe.id, ratesText(recipe, this.name)]),
    ),
  );
  public readonly lastRequest = signal('');
  /** Reads from afar are free; the footer says how to unlock the controls. */
  public readonly reachNotice = computed(() => {
    if (!this.runtime.inspectionOutOfReach()) return '';
    const place = this.selected()?.vehicle
      ? 'next to the buggy'
      : `within ${OPENING_SETTINGS.reach} m`;
    return `Viewing from a distance. Move ${place} to make changes.`;
  });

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
}
