import { Component, afterNextRender, inject, viewChild, ElementRef } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { GameRuntimeService } from '../game-runtime.service';

@Component({
  selector: 'app-handcraft-exit-warning',
  imports: [CdkTrapFocus],
  host: { '(keydown.escape)': 'stay($event)' },
  templateUrl: './handcraft-exit-warning.component.html',
  styleUrl: './handcraft-exit-warning.component.scss',
})
export class HandcraftExitWarningComponent {
  protected readonly runtime = inject(GameRuntimeService);
  private readonly stayButton = viewChild.required<ElementRef<HTMLButtonElement>>('stayButton');

  public constructor() {
    afterNextRender(() => this.stayButton().nativeElement.focus());
  }

  public stay(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.runtime.resolveWorkExit(false);
  }
}
