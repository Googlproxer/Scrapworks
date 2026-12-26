import {
  afterNextRender,
  Component,
  Injector,
  computed,
  ElementRef,
  inject,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { injectControlPrompts } from '../../../controls/control-prompts';
import { OpeningPanel } from '../opening-panel';
import { RESEARCH_LAB_RULES, RESEARCH_ROADMAP } from '@content/first-factory';
import type { OpeningCommand } from '@contracts/opening';

import type { OpeningTechnology } from '@content/opening';
import {
  researchPrerequisitesMet,
  researchRemovalGroup,
  validResearchQueue,
} from '@core/research-prerequisites';
import { TechnologyTreeComponent } from './technology-tree/technology-tree.component';

import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { MaterialPlanComponent } from '../material-plan/material-plan.component';
import type { OpeningDestination } from '../opening-plan';
import { activeResearchStatus } from '../research-status';
import { outstandingResearch } from './technology-tree/technology-tree';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { NgOptimizedImage } from '@angular/common';
import {
  technologyStateIcon,
  type TechnologyState,
} from './technology-tree/technology-tree.component';

@Component({
  selector: 'app-research-panel',
  imports: [ItemSprite, TechnologyTreeComponent, MaterialPlanComponent, HelpHint, NgOptimizedImage],
  templateUrl: './research-panel.component.html',
  styleUrl: './research-panel.component.scss',
  host: { role: 'region', 'aria-labelledby': 'research-title' },
})
export class ResearchPanelComponent extends OpeningPanel {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly prompts = injectControlPrompts();
  private readonly queueHeading = viewChild<ElementRef<HTMLElement>>('queueHeading');
  private readonly details = viewChild<ElementRef<HTMLElement>>('details');
  private readonly confirmation = viewChild<ElementRef<HTMLElement>>('confirmation');
  /** The details were opened from the queue, so closing them returns there. */
  private openedFromQueue = false;
  public readonly navigate = output<OpeningDestination>();
  public readonly removal = signal<readonly string[]>([]);
  /** Width of the detail drawer; the tree keeps selected nodes clear of it. */
  public readonly drawerWidth = 344;
  public readonly helpText = computed(() => {
    const onController = !!this.prompts.controller();
    return [
      'Choose a technology to see its costs and queue it. Field research works the first task in the queue whenever its prerequisites are researched.',
      'Research permanently spends the listed materials. Moving or removing a queued task keeps invested materials and progress.',
      `A supplied and powered lab works at up to ${RESEARCH_LAB_RULES.rate}× field speed on the same task.`,
      onController
        ? `Hold ${this.prompts.ui('quickModifier')} and press left or right on a queue tile to reorder it.`
        : 'Drag queue tiles to reorder them, or use Alt+Left / Alt+Right and Delete on a focused tile.',
      onController
        ? `Pan the tree with ${this.prompts.ui('scroll')}.`
        : 'Drag the tree to pan and scroll to zoom.',
      ...(() => {
        const planned = RESEARCH_ROADMAP.filter(
          (entry) => !this.technologies.some((technology) => technology.id === entry.id),
        );
        return planned.length
          ? ['Planned later: ' + planned.map((entry) => entry.name).join(', ') + '.']
          : [];
      })(),
    ].join(' ');
  });
  public readonly dragged = signal<string | null>(null);
  public readonly dropIndex = signal<number | null>(null);
  public readonly queue = computed(() =>
    (this.opening()?.state.researchQueue ?? []).map((id) =>
      this.technologies.find((technology) => technology.id === id)!,
    ),
  );
  public readonly active = computed(() => this.queue().at(0) ?? null);
  public readonly selectedId = linkedSignal<number, string | null>({
    source: () => this.runtime.restoreRevision?.() ?? 0,
    computation: () => null,
  });
  public readonly selected = computed(() =>
    this.technologies.find((technology) => technology.id === this.selectedId()),
  );
  /** One item sprite per technology: its first recipe output, else blueprint, else cost. */
  public readonly icons = computed(() =>
    Object.fromEntries(
      this.catalogue().technologies.map((technology) => [
        technology.id,
        this.researchIcon(technology),
      ]),
    ),
  );
  public readonly outstanding = computed(() => {
    const selected = this.selectedId();
    const ledgers = this.opening()?.ledgers ?? {};
    const branch = outstandingResearch(selected, this.technologies, ledgers);
    return this.technologies.filter(
      (tech) => tech.id !== selected && branch.nodes.has(tech.id) && !ledgers[tech.id]?.unlocked,
    );
  });

  public prerequisitesMet(technology: OpeningTechnology): boolean {
    return researchPrerequisitesMet(technology, this.opening()?.ledgers ?? {});
  }

  public queueCommand(command: OpeningCommand): void {
    if (command.type === 'research-queue' && command.action === 'add') {
      const technology = this.technologies.find((entry) => entry.id === command.technology);
      if (!technology || !this.canQueue(technology.id) || this.queued(technology.id)) return;
    }
    this.runtime.command(command);
    this.settleFocus();
  }

  public selectTechnology(id: string, focusNode = true): void {
    if (!this.technologies.some((technology) => technology.id === id)) return;
    this.selectedId.set(id);
    if (!focusNode) return;
    if (this.prompts.controller()) this.enterDetails();
    else this.find(`[data-technology="${id}"]`)?.focus();
  }

  protected openTile(id: string): void {
    this.selectTechnology(id, false);
    this.enterDetails(true);
  }

  /**
   * A controller goes straight to what can be done with the chosen technology, so pressing the same
   * button twice queues it. A mouse or keyboard stays where it is.
   */
  protected enterDetails(fromQueue = false): void {
    this.openedFromQueue = fromQueue;
    if (this.prompts.controller()) this.focusDetails();
  }

  /** Close the details and return to the technology they were opened from. */
  protected closeDetails(): void {
    const id = this.selectedId();
    this.selectedId.set(null);
    const tile = this.openedFromQueue ? this.find(`[data-queue-tile="${id}"]`) : null;
    (tile ?? this.find(`[data-technology="${id}"]`))?.focus();
  }

  private focusDetails(): void {
    afterNextRender(
      () => {
        const details = this.details()?.nativeElement;
        // A technology that cannot be queued yet leads to the ones to research first.
        for (const target of ['[data-research-action]', '.tile', '[data-controller-back]']) {
          const button = details?.querySelector<HTMLElement>(`button${target}:enabled`);
          if (button) return button.focus();
        }
      },
      { injector: this.injector },
    );
  }

  /** After a queue change a controller stays in the open details; others go to the queue. */
  private settleFocus(): void {
    if (this.prompts.controller() && this.selected()) this.focusDetails();
    else this.queueHeading()?.nativeElement.focus();
  }

  private find(selector: string): HTMLElement | null {
    return this.element.nativeElement.querySelector<HTMLElement>(selector);
  }

  public queuePosition(id: string): number {
    return this.opening()?.state.researchQueue.indexOf(id) ?? -1;
  }

  public move(id: string, index: number): void {
    if (!this.canMove(id, index)) return;
    this.queueCommand({ type: 'research-queue', action: 'move', technology: id, index });
  }

  public stateIcon(technology: OpeningTechnology): string {
    const ledgers = this.opening()?.ledgers ?? {},
      work = this.opening()?.observations?.researchWork;
    const state: TechnologyState = ledgers[technology.id]?.unlocked
      ? 'Researched'
      : work?.technology === technology.id && (work.field || work.lab)
        ? 'Researching'
        : researchPrerequisitesMet(technology, ledgers)
          ? 'Available'
          : 'Locked';
    return technologyStateIcon(state);
  }

  public unlocks(id: string): { id: string; item: string; label: string }[] {
    return [
      ...this.unlockedRecipes(id).map((recipe) => ({
        id: 'recipe:' + recipe.id,
        item: recipe.outputs[0]?.item ?? 'mini-fabricator',
        label: `${recipe.name} recipe · ${this.materials(recipe.inputs)}`,
      })),
      ...this.equipment(id).map((blueprint) => ({
        id: 'blueprint:' + blueprint.id,
        item: blueprint.id,
        label: `${blueprint.name} blueprint · ${this.materials(blueprint.inputs)}`,
      })),
    ];
  }

  public tileKey(event: KeyboardEvent, id: string, index: number): void {
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const destination = index + (event.key === 'ArrowLeft' ? -1 : 1);
      if (!this.canMove(id, destination)) return;
      this.runtime.command({
        type: 'research-queue',
        action: 'move',
        technology: id,
        index: destination,
      });
      this.refocusTile(id);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.askRemove(id);
    }
  }

  public dragStart(event: DragEvent, id: string): void {
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragged.set(id);
  }

  public dragOver(event: DragEvent, index: number): void {
    const id = this.dragged();
    if (!id) return;
    const current = this.queuePosition(id);
    const destination = index > current ? index - 1 : index;
    if (destination !== current && !this.canMove(id, destination)) {
      this.dropIndex.set(null);
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.dropIndex.set(index);
  }

  public drop(event: DragEvent, index: number): void {
    const id = this.dragged();
    this.dragEnd();
    if (!id) return;
    event.preventDefault();
    const current = this.queuePosition(id);
    const destination = index > current ? index - 1 : index;
    if (destination === current || !this.canMove(id, destination)) return;
    this.runtime.command({
      type: 'research-queue',
      action: 'move',
      technology: id,
      index: destination,
    });
  }

  public dragEnd(): void {
    this.dragged.set(null);
    this.dropIndex.set(null);
  }

  private refocusTile(id: string): void {
    afterNextRender(
      () =>
        this.element.nativeElement
          .querySelector<HTMLButtonElement>(`[data-queue-tile="${id}"]`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  public canQueue(id: string): boolean {
    const opening = this.opening();
    return (
      !!opening &&
      validResearchQueue([...opening.state.researchQueue, id], this.technologies, opening.ledgers)
    );
  }

  public canMove(id: string, destination: number): boolean {
    const opening = this.opening();
    if (!opening) return false;
    const queue = [...opening.state.researchQueue];
    const index = queue.indexOf(id);
    if (destination < 0 || destination >= queue.length || index < 0) return false;
    queue.splice(index, 1);
    queue.splice(destination, 0, id);
    return validResearchQueue(queue, this.technologies, opening.ledgers);
  }

  public askRemove(id: string): void {
    const opening = this.opening();
    if (!opening) return;
    const group = researchRemovalGroup(
      id,
      opening.state.researchQueue,
      this.technologies,
      opening.ledgers,
    );
    if (group.length > 1) {
      this.removal.set(group);
      if (this.prompts.controller())
        afterNextRender(
          () =>
            this.confirmation()
              ?.nativeElement.querySelector<HTMLElement>('[data-controller-back]')
              ?.focus(),
          { injector: this.injector },
        );
    } else if (group.length)
      this.queueCommand({ type: 'research-queue', action: 'remove', technology: id });
  }

  public resolveRemoval(confirmed: boolean): void {
    const group = this.removal();
    if (confirmed && group.length)
      this.queueCommand({ type: 'research-queue', action: 'remove', technology: group[0], group });
    this.removal.set([]);
    this.settleFocus();
  }

  public queued(id: string): boolean {
    return this.opening()?.state.researchQueue.includes(id) ?? false;
  }

  public equipment(id: string) {
    return this.catalogue().blueprints.filter((equipment) => equipment.technology === id);
  }

  public unlockedRecipes(id: string) {
    return this.recipes.filter((recipe) => recipe.technology === id);
  }

  public researchIcon(technology: OpeningTechnology): string {
    return (
      this.unlockedRecipes(technology.id)[0]?.outputs[0]?.item ??
      this.equipment(technology.id)[0]?.id ??
      technology.costs[0]?.item ??
      ''
    );
  }

  public researchStatus(technology: OpeningTechnology): string {
    const opening = this.opening(),
      ledger = opening?.ledgers[technology.id];
    if (ledger?.unlocked) return 'Complete';
    const position = opening?.state.researchQueue.indexOf(technology.id) ?? -1;
    if (position > 0)
      return this.prerequisitesMet(technology)
        ? `Queued ${position + 1}`
        : `Planned ${position + 1} · waiting for prerequisites`;
    if (position === -1) {
      if (ledger?.work) return 'Progress retained; queue to resume';
      if (!this.prerequisitesMet(technology))
        return this.canQueue(technology.id)
          ? 'Can plan behind queued prerequisites'
          : 'Blocked until prerequisites are researched or queued first';
      return 'Available; not queued';
    }
    return activeResearchStatus(this.runtime.world(), technology);
  }
}
