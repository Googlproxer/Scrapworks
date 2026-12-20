import { afterNextRender, Component, computed, ElementRef, inject, viewChild } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ITEM_NAMES } from '@content/opening';
import { GameRuntimeService } from '../game-runtime.service';

/** Asks before deconstruct mode removes a working machine; keeping it is the default. */
@Component({
  selector: 'app-deconstruction-warning',
  imports: [CdkTrapFocus],
  host: { '(keydown.escape)': 'keep($event)' },
  templateUrl: './deconstruction-warning.component.html',
  styleUrl: './deconstruction-warning.component.scss',
})
export class DeconstructionWarningComponent {
  protected readonly runtime = inject(GameRuntimeService);
  private readonly keepButton = viewChild.required<ElementRef<HTMLButtonElement>>('keepButton');
  protected readonly name = computed(() => {
    const warning = this.runtime.deconstructionWarning();
    return warning ? (ITEM_NAMES[warning.buildingId] ?? warning.buildingId) : '';
  });

  public constructor() {
    afterNextRender(() => this.keepButton().nativeElement.focus());
  }

  public keep(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.runtime.resolveDeconstruction(false);
  }
}
