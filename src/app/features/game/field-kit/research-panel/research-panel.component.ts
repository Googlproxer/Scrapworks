import {
  Component,
  computed,
  ElementRef,
  inject,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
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

@Component({
  selector: 'app-research-panel',
  imports: [ItemSprite, TechnologyTreeComponent, MaterialPlanComponent],
  templateUrl: './research-panel.component.html',
  styleUrl: './research-panel.component.scss',
  host: { role: 'region', 'aria-labelledby': 'research-title' },
})
export class ResearchPanelComponent extends OpeningPanel {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly queueHeading = viewChild<ElementRef<HTMLElement>>('queueHeading');
  public readonly navigate = output<OpeningDestination>();
  public readonly removal = signal<readonly string[]>([]);
  public readonly roadmap = RESEARCH_ROADMAP.filter(
    (t) => !this.technologies.some((technology) => technology.id === t.id),
  );
  public readonly labRate = RESEARCH_LAB_RULES.rate;
  public readonly queue = computed(() =>
    (this.opening()?.state.researchQueue ?? []).map((id) =>
      this.technologies.find((technology) => technology.id === id)!,
    ),
  );
  public readonly active = computed(() => this.queue().at(0) ?? null);
  public readonly selectedId = linkedSignal({
    source: () => this.runtime.restoreRevision?.() ?? 0,
    computation: () =>
      untracked(
        () =>
          this.active()?.id ??
          this.technologies.find((technology) => this.availability(technology) === 'available')
            ?.id ??
          this.technologies[0].id,
      ),
  });
  public readonly selected = computed(() =>
    this.technologies.find((technology) => technology.id === this.selectedId())!,
  );

  public prerequisitesMet(technology: OpeningTechnology): boolean {
    return researchPrerequisitesMet(technology, this.opening()?.ledgers ?? {});
  }

  public availability(technology: OpeningTechnology): 'researched' | 'available' | 'locked' {
    return this.opening()?.ledgers[technology.id]?.unlocked
      ? 'researched'
      : this.prerequisitesMet(technology)
        ? 'available'
        : 'locked';
  }

  public queueCommand(command: OpeningCommand): void {
    if (command.type === 'research-queue' && command.action === 'add') {
      const technology = this.technologies.find((entry) => entry.id === command.technology);
      if (!technology || !this.canQueue(technology.id) || this.queued(technology.id)) return;
    }
    this.runtime.command(command);
    this.queueHeading()?.nativeElement.focus();
  }

  public selectTechnology(id: string): void {
    if (!this.technologies.some((technology) => technology.id === id)) return;
    this.selectedId.set(id);
    const button = this.element.nativeElement.querySelector<HTMLButtonElement>(
      `[data-technology="${id}"]`,
    );
    button?.focus();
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
    if (group.length > 1) this.removal.set(group);
    else if (group.length)
      this.queueCommand({ type: 'research-queue', action: 'remove', technology: id });
  }

  public resolveRemoval(confirmed: boolean): void {
    const group = this.removal();
    if (confirmed && group.length)
      this.queueCommand({ type: 'research-queue', action: 'remove', technology: group[0], group });
    this.removal.set([]);
    this.queueHeading()?.nativeElement.focus();
  }

  public queued(id: string): boolean {
    return this.opening()?.state.researchQueue.includes(id) ?? false;
  }

  public technologyName(id: string): string {
    return this.technologies.find((technology) => technology.id === id)?.name ?? id;
  }

  public history(item: string): number {
    return item === 'scrap'
      ? (this.opening()?.extracted[item] ?? 0)
      : (this.runtime.world()?.productionTotals[item] ?? 0);
  }

  public eligibility(technology: OpeningTechnology, item: string): number {
    return technology.eligibility.find((cost) => cost.item === item)?.quantity ?? 0;
  }

  public equipment(id: string) {
    return this.catalogue().blueprints.filter((equipment) => equipment.technology === id);
  }

  public unlockedRecipes(id: string) {
    return this.recipes.filter((recipe) => recipe.technology === id);
  }

  public technologyReady(technology: OpeningTechnology): boolean {
    const opening = this.opening();
    return (
      !!opening &&
      this.prerequisitesMet(technology) &&
      technology.eligibility.every(
        (cost) =>
          (cost.item === 'scrap'
            ? (opening.extracted[cost.item] ?? 0)
            : (this.runtime.world()?.productionTotals[cost.item] ?? 0)) >= cost.quantity,
      )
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
      return this.technologyReady(technology)
        ? 'Available; not queued'
        : 'Needs cumulative extraction / production; may be queued';
    }
    return activeResearchStatus(this.runtime.world(), technology);
  }
}
