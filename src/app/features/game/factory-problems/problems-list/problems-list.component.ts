import { Component, inject, output } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { ITEM_NAMES, OPENING_SETTINGS } from '@content/opening';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { FactoryProblemsService } from '../factory-problems.service';

/**
 * Settled factory problems with Locate and Inspect actions. Shared by the HUD alert
 * popover and the Field Kit's Factory tab.
 */
@Component({
  imports: [ItemSprite, NgOptimizedImage],
  selector: 'app-problems-list',
  templateUrl: './problems-list.component.html',
  styleUrl: './problems-list.component.scss',
})
export class ProblemsListComponent {
  private readonly problems = inject(FactoryProblemsService);
  public readonly rows = this.problems.rows;
  /** Emitted after Locate or Inspect, when the player's attention moves to the world. */
  public readonly acted = output();
  protected readonly reach = OPENING_SETTINGS.reach;

  public label(buildingId: string): string {
    return ITEM_NAMES[buildingId] ?? buildingId;
  }

  public locate(id: string): void {
    this.problems.locate(id);
    this.acted.emit();
  }

  public inspect(id: string): void {
    this.problems.inspect(id);
    this.acted.emit();
  }
}
