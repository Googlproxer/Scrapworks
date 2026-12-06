import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  signal,
  effect,
  untracked,
  viewChild,
} from '@angular/core';
import { FIELD_MANUAL, guideStep } from './opening-guide';
import { CdkTrapFocus } from '@angular/cdk/a11y';

import { GameRuntimeService } from '../game-runtime.service';
import { InventoryPanelComponent } from './inventory-panel/inventory-panel.component';
import { HandcraftPanelComponent } from './handcraft-panel/handcraft-panel.component';
import { MiniFabPanelComponent } from './minifab-panel/minifab-panel.component';
import { ResearchPanelComponent } from './research-panel/research-panel.component';
import { FactoryPanelComponent } from './factory-panel/factory-panel.component';
import { GameplaySaveService } from '../../save/gameplay-save.service';
import { BindingLabels } from '../../controls/binding-labels.service';
import { defaultProfile } from '@contracts/input';
import { MaterialPlanComponent } from './material-plan/material-plan.component';
import { catalogueFor, materialPlan, type OpeningDestination } from './opening-plan';
import { activeResearchStatus } from './research-status';
import { ITEM_NAMES, personalWorkSeconds } from '@content/opening';
import { minifabStatus } from '../../ui/opening-labels';

@Component({
  imports: [
    InventoryPanelComponent,
    HandcraftPanelComponent,
    MiniFabPanelComponent,
    ResearchPanelComponent,
    FactoryPanelComponent,
    MaterialPlanComponent,
    CdkTrapFocus,
  ],
  selector: 'app-field-kit',
  styleUrl: './field-kit.component.scss',
  templateUrl: './field-kit.component.html',
})
export class FieldKitComponent {
  public readonly saves = inject(GameplaySaveService, { optional: true });
  public readonly runtime = inject(GameRuntimeService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly labels = inject(BindingLabels);
  private readonly researchPanel = viewChild(ResearchPanelComponent);
  private readonly handcraftPanel = viewChild(HandcraftPanelComponent);
  private readonly miniFabPanel = viewChild(MiniFabPanelComponent);
  private targeting = false;
  public readonly opening = computed(() => this.runtime.world()?.opening);
  public readonly miniFabAvailable = computed(() => !!this.opening()?.state.minifab.owned);

  public readonly usedSlots = computed(() => this.opening()?.bag.slots.filter(Boolean).length ?? 0);
  private readonly controls = computed(() => {
    const bindings = (this.runtime.settings?.profile() ?? defaultProfile).contexts.gameplay;

    const label = (action: keyof typeof bindings) =>
      bindings[action].map((binding) => this.labels.binding(binding)).join(' / ') ||
      this.labels.action(action);

    return {
      move: label('move'),
      salvage: label('salvage'),
      toggle: label('toggleSalvage'),
      build: label('build'),
      rotate: label('rotatePlacement'),
      confirm: label('confirm'),
      interact: label('interact'),
    };
  });
  public readonly guide = computed(() => guideStep(this.runtime.world(), this.controls()));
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
    if (
      !mini?.owned ||
      (!mini.request && !mini.job && !mini.output.length && mini.status === 'idle')
    )
      return null;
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
      progress: job && mini.job ? 1 - mini.job.remaining / personalWorkSeconds(job) : 0,
    };
  });
  public readonly guideCollapsed = signal(false);
  public readonly workArea = signal<'inventory' | 'craft'>('inventory');
  public readonly manualCrafting = signal(false);
  public readonly manual = FIELD_MANUAL;

  public toggleGuide(): void {
    this.guideCollapsed.update((value) => !value);
  }

  public constructor() {
    let previousMiniFab: boolean | undefined;
    effect(() => {
      this.runtime.restoreRevision?.();
      untracked(() => {
        this.activeTab.set('inventory');
        this.manualCrafting.set(false);
      });
    });
    afterRenderEffect(() => {
      if (this.runtime.workExitWarning())
        this.element.nativeElement.querySelector<HTMLButtonElement>('[data-stay]')?.focus();
      else if (
        this.runtime.fieldKitOpen() &&
        !this.targeting &&
        (this.runtime.canFocusCrafting?.() ?? true)
      )
        this.element.nativeElement.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
    });
    afterRenderEffect(() => {
      const available = this.miniFabAvailable();
      if (previousMiniFab !== undefined && previousMiniFab !== available) {
        const pane = this.element.nativeElement.querySelector<HTMLElement>('#kit-crafting-work');
        if (pane) {
          pane.scrollTop = 0;
          if (pane.offsetWidth && pane.ownerDocument.activeElement === pane.ownerDocument.body)
            pane.querySelector<HTMLElement>('[data-craft-heading]')?.focus({ preventScroll: true });
        }
      }
      previousMiniFab = available;
    });
  }

  public readonly activeTab = signal<'inventory' | 'research' | 'factory' | 'guide'>('inventory');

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
        this.manualCrafting.set(false);
      }
      if (destination.kind === 'equipable') this.workArea.set('inventory');
      afterNextRender(
        () => {
          const element = this.element.nativeElement;
          if (destination.kind === 'research')
            this.researchPanel()?.selectTechnology(destination.id);
          else if (destination.kind === 'craft') {
            const panel = this.miniFabPanel() ?? this.handcraftPanel();
            panel?.selectRecipe(destination.id, destination.quantity);
            element.querySelector<HTMLElement>('[data-craft-heading]')?.focus();
          } else if (destination.kind === 'equipable') {
            const details = element.querySelector<HTMLDetailsElement>('[data-equipable]');
            if (details) details.open = true;
            details?.querySelector<HTMLElement>('summary')?.focus();
          } else
            element
              .querySelector<HTMLElement>(
                destination.kind === 'factory' ? '#factory-tab' : '#guide-panel',
              )
              ?.focus();
          this.targeting = false;
        },
        { injector: this.injector },
      );
    });
  }

  public toggleCraftExecutor(): void {
    this.runtime.requestWorkExit(() => this.manualCrafting.update((manual) => !manual));
  }

  public actionLabel(destination: OpeningDestination): string {
    if (destination.kind === 'research') return 'Open Research';
    if (destination.kind === 'craft')
      return this.miniFabAvailable() ? 'Open MiniFab' : 'Open Crafting';
    if (destination.kind === 'equipable') return 'Open Equipable';
    return 'Open Factory';
  }

  public selectTab(tab: 'inventory' | 'research' | 'factory' | 'guide'): void {
    if (tab === this.activeTab()) return;
    this.runtime.requestWorkExit(() => {
      this.runtime.command({ type: 'handcraft-ui', visible: false });
      this.activeTab.set(tab);
      this.element.nativeElement.querySelector<HTMLButtonElement>(`#${tab}-tab`)?.focus();
    });
  }

  public tabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = ['inventory', 'research', 'factory', 'guide'] as const;
    const index = tabs.indexOf(this.activeTab());
    const tab =
      event.key === 'Home'
        ? tabs[0]
        : event.key === 'End'
          ? tabs[tabs.length - 1]
          : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    this.selectTab(tab);
  }

  public seconds(value: number): string {
    return Math.max(0, value).toFixed(1);
  }

  public percent(fraction: number): string {
    return `${Math.round(fraction * 100)}%`;
  }
}
