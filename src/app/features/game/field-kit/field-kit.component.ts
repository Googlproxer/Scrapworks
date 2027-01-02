import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  model,
  signal,
  effect,
  untracked,
  viewChild,
  DestroyRef,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { timer, Subscription } from 'rxjs';
import { guideStep } from './opening-guide';
import { HandcraftExitWarningComponent } from '../handcraft-exit-warning/handcraft-exit-warning.component';

import { GameRuntimeService } from '../game-runtime.service';
import { InventoryPanelComponent } from './inventory-panel/inventory-panel.component';
import { HandcraftPanelComponent } from './handcraft-panel/handcraft-panel.component';
import { MiniFabPanelComponent } from './minifab-panel/minifab-panel.component';
import { ResearchPanelComponent } from './research-panel/research-panel.component';
import { FactoryPanelComponent } from './factory-panel/factory-panel.component';
import { GameplaySaveService } from '../../save/gameplay-save.service';
import { injectControlPrompts } from '../../controls/control-prompts';
import { InputPromptComponent } from '../../controls/input-prompt/input-prompt.component';
import { ManualPanelComponent } from './manual-panel/manual-panel.component';
import { catalogueFor, materialPlan, type OpeningDestination } from './opening-plan';
import { activeResearchStatus } from './research-status';
import { ITEM_NAMES, personalWorkSeconds } from '@content/opening';
import { minifabStatus } from '../../ui/opening-labels';
import { InventoryAssignments } from '../inventory-slots/inventory-assignments';
import { PlaceableToolbarComponent } from '../placeable-toolbar/placeable-toolbar.component';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { StatusStripComponent } from '../status-strip/status-strip.component';

export const FIELD_KIT_TABS = ['inventory', 'research', 'factory', 'guide'] as const;

export type FieldKitTab = (typeof FIELD_KIT_TABS)[number];

@Component({
  imports: [
    InputPromptComponent,
    InventoryPanelComponent,
    HandcraftPanelComponent,
    MiniFabPanelComponent,
    ResearchPanelComponent,
    FactoryPanelComponent,
    ManualPanelComponent,
    HandcraftExitWarningComponent,
    PlaceableToolbarComponent,
    NgTemplateOutlet,
    HelpHint,
    StatusStripComponent,
  ],
  providers: [InventoryAssignments],
  selector: 'app-field-kit',
  host: { '[attr.data-exclusive-focus]': "runtime.fieldKitOpen() ? '' : null" },
  styleUrl: './field-kit.component.scss',
  templateUrl: './field-kit.component.html',
})
export class FieldKitComponent {
  public readonly saves = inject(GameplaySaveService, { optional: true });
  public readonly runtime = inject(GameRuntimeService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly prompts = injectControlPrompts();
  public readonly assignments = inject(InventoryAssignments);
  private readonly researchPanel = viewChild(ResearchPanelComponent);
  private readonly manualPanel = viewChild(ManualPanelComponent);
  private readonly handcraftPanel = viewChild(HandcraftPanelComponent);
  private readonly miniFabPanel = viewChild(MiniFabPanelComponent);
  private readonly toolbar = viewChild(PlaceableToolbarComponent);
  private outline?: Subscription;
  private targeting = false;
  public readonly opening = computed(() => this.runtime.world()?.opening);
  public readonly miniFabAvailable = computed(() => !!this.opening()?.state.minifab.owned);

  private readonly controls = computed(() => {
    const label = this.prompts.gameplay;

    return {
      move: label('move'),
      salvage: label('salvage'),
      toggle: label('toggleSalvage'),
      build: label('build'),
      rotate: label('rotatePlacement'),
      confirm: label('confirm'),
      interact: label('interact'),
      help: label('controlsHelp'),
    };
  });
  public readonly guide = computed(() =>
    guideStep(
      this.runtime.world(),
      (deposit) => this.runtime.depositDistance(deposit),
      this.controls(),
    ),
  );
  private readonly spatialCue = computed(
    () => ({ title: this.guide().title, marker: this.guide().marker }),
    {
      equal: (a, b) => a.title === b.title && JSON.stringify(a.marker) === JSON.stringify(b.marker),
    },
  );
  public readonly researchActivity = computed(() => {
    const world = this.runtime.world();
    const opening = world?.opening;
    const tech = catalogueFor(world).technologies.find(
      (entry) => entry.id === opening?.state.researchQueue[0],
    );
    if (!opening || !tech) return null;
    return {
      id: tech.id,
      name: tech.name,
      status: activeResearchStatus(world, tech),
      progress: (opening.ledgers[tech.id]?.work ?? 0) / tech.seconds,
    };
  });
  public readonly miniActivity = computed(() => {
    const world = this.runtime.world();
    const mini = world?.opening?.state.minifab;
    if (!mini?.owned) return null;
    const recipes = catalogueFor(world).recipes;
    const job = recipes.find((recipe) => recipe.id === mini.job?.recipe);
    const target = recipes.find((recipe) => recipe.id === mini.request?.recipe) ?? job;
    const missing =
      target && mini.status === 'ingredients'
        ? materialPlan(world, { kind: 'craft', id: target.id, quantity: 1 }).missing.at(-1)
        : undefined;
    return {
      id: target?.id,
      name: target?.name ?? 'MiniFab',
      status: missing
        ? `Waiting for ${missing.quantity} ${ITEM_NAMES[missing.item] ?? missing.item}`
        : minifabStatus(mini),
      remaining: mini.request?.left,
      progress: job && mini.job ? 1 - mini.job.remaining / personalWorkSeconds(job) : null,
    };
  });
  public readonly guideCollapsed = signal(false);
  public readonly workArea = signal<'inventory' | 'craft'>('inventory');
  public readonly craftDetails = signal(false);
  public readonly objectiveActionLabel = computed(() => {
    const action = this.guide().action;
    return action ? this.actionLabel(action) : '';
  });

  public toggleGuide(): void {
    this.guideCollapsed.update((value) => !value);
  }

  public showRecipeDetails(): void {
    this.craftDetails.set(true);
    afterNextRender(
      () => {
        const root = this.element.nativeElement;
        // Pressing the same controller button twice crafts the recipe; one that cannot start stays put.
        const craft = this.prompts.controller()
          ? root.querySelector<HTMLElement>('[data-craft-action]:enabled')
          : null;
        if (craft) return craft.focus();
        const recipes = root.querySelector<HTMLElement>('.recipe-list');
        if (recipes && !recipes.getClientRects().length)
          root.querySelector<HTMLElement>('[data-craft-heading]')?.focus();
      },
      { injector: this.injector },
    );
  }

  public focusCraftArea(event: FocusEvent): void {
    this.workArea.set('craft');
    if (!(event.target instanceof HTMLElement)) return;
    if (event.target.closest('.recipe-list')) this.craftDetails.set(false);
    else if (event.target.closest('.recipe-detail')) this.craftDetails.set(true);
  }

  public constructor() {
    let previousMiniFab: boolean | undefined;
    let previousRestore = this.runtime.restoreRevision?.();
    inject(DestroyRef).onDestroy(() => this.outline?.unsubscribe());
    effect((cleanup) => {
      const cue = this.spatialCue();
      if (!cue.marker || this.guideCollapsed() || this.runtime.fieldKitOpen()) return;
      this.runtime.worldGuidance?.set(cue.marker);
      const timeout = timer(4500).subscribe(() => this.runtime.worldGuidance?.set(null));
      cleanup(() => {
        timeout.unsubscribe();
        this.runtime.worldGuidance?.set(null);
      });
    });
    effect(() => {
      const restore = this.runtime.restoreRevision?.();
      untracked(() => {
        if (restore !== previousRestore) this.activeTab.set('inventory');
        previousRestore = restore;
        if (this.opening()?.state.handcraft || this.opening()?.state.minifab.request) {
          this.workArea.set('craft');
          this.craftDetails.set(true);
        }
      });
    });
    afterRenderEffect(() => {
      if (
        this.runtime.fieldKitOpen() &&
        !this.runtime.workExitWarning() &&
        !this.runtime.machineInspectionId?.() &&
        !this.targeting &&
        (this.runtime.canFocusCrafting?.() ?? true)
      )
        this.element.nativeElement.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
    });
    afterRenderEffect(() => {
      const available = this.miniFabAvailable();
      if (previousMiniFab !== undefined && previousMiniFab !== available) {
        untracked(() => {
          if (this.activeTab() !== 'inventory' || this.workArea() !== 'craft') return;
          const pane = this.element.nativeElement.querySelector<HTMLElement>('#kit-crafting-work');
          if (!pane?.offsetWidth || pane.ownerDocument.activeElement !== pane.ownerDocument.body)
            return;
          this.craftDetails.set(true);

          const focusHeading = () =>
            pane.querySelector<HTMLElement>('[data-craft-heading]')?.focus({ preventScroll: true });

          focusHeading();
          afterNextRender(focusHeading, { injector: this.injector });
        });
      }
      previousMiniFab = available;
    });
  }

  public readonly activeTab = model<FieldKitTab>('inventory');

  public navigate(destination: OpeningDestination): void {
    this.runtime.requestWorkExit(() => {
      this.targeting = true;
      if (!this.runtime.fieldKitOpen()) this.runtime.toggleFieldKit();
      this.activeTab.set(
        destination.kind === 'research'
          ? 'research'
          : destination.kind === 'factory'
            ? 'factory'
            : destination.kind === 'plan'
              ? 'guide'
              : 'inventory',
      );
      if (destination.kind === 'craft') {
        this.workArea.set('craft');
        this.craftDetails.set(true);
      }
      if (destination.kind === 'inventory') {
        this.workArea.set('inventory');
        this.assignments.chooseItem(destination.item);
      }
      afterNextRender(
        () => {
          const element = this.element.nativeElement;
          if (destination.kind === 'research') {
            if (destination.id) this.researchPanel()?.selectTechnology(destination.id);
            afterNextRender(
              () => this.highlight([element.querySelector('[data-research-action]')]),
              { injector: this.injector },
            );
          } else if (destination.kind === 'craft') {
            const panel = this.miniFabPanel() ?? this.handcraftPanel();
            if (destination.id) panel?.selectRecipe(destination.id);
            element.querySelector<HTMLElement>('[data-craft-heading]')?.focus();
            this.highlight([element.querySelector('[data-craft-action]')]);
          } else if (destination.kind === 'inventory') {
            const item = [...element.querySelectorAll<HTMLElement>('[data-bag-item]')].find(
              (cell) => cell.dataset['bagItem'] === destination.item,
            );
            item?.focus();
            if (destination.item !== 'prybar') this.toolbar()?.expanded.set(true);
            const target =
              destination.item === 'prybar' ? '[data-tool-slot]' : '[data-suggested-slot]';
            this.highlight([item, element.querySelector(target)]);
          } else {
            if (destination.kind === 'plan') this.manualPanel()?.selectTopic('objective');
            element
              .querySelector<HTMLElement>(
                destination.kind === 'factory' ? '#factory-tab' : '#guide-panel',
              )
              ?.focus();
          }
          this.targeting = false;
        },
        { injector: this.injector },
      );
    });
  }

  public actionLabel(destination: OpeningDestination): string {
    if (destination.kind === 'research') return 'Research';
    if (destination.kind === 'craft')
      return this.miniFabAvailable() &&
        catalogueFor(this.runtime.world()).recipes.find((recipe) => recipe.id === destination.id)
          ?.minifab
        ? 'MiniFab'
        : 'Craft';
    if (destination.kind === 'inventory')
      return destination.item === 'prybar' ? 'Equip tool' : 'Assign item';
    return destination.kind === 'plan' ? 'Field Manual' : 'Factory';
  }

  private highlight(targets: readonly (Element | null | undefined)[]): void {
    this.outline?.unsubscribe();
    for (const target of targets) target?.setAttribute('data-guide-highlight', '');
    this.outline = timer(3500).subscribe();
    this.outline.add(() => {
      for (const target of targets) target?.removeAttribute('data-guide-highlight');
    });
  }

  public selectTab(tab: FieldKitTab): void {
    if (tab === this.activeTab()) return;
    this.runtime.requestWorkExit(() => {
      if (tab !== 'inventory') this.assignments.cancel();
      this.runtime.command({ type: 'handcraft-ui', visible: false });
      this.activeTab.set(tab);
      this.element.nativeElement.querySelector<HTMLButtonElement>(`#${tab}-tab`)?.focus();
    });
  }

  public tabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = FIELD_KIT_TABS;
    const index = tabs.indexOf(this.activeTab());
    const tab =
      event.key === 'Home'
        ? tabs[0]
        : event.key === 'End'
          ? tabs[tabs.length - 1]
          : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    this.selectTab(tab);
  }
}
