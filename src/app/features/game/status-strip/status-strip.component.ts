import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { dayClock } from '@content/factory';
import { UiInputAdapterService } from '@app/features/ui/ui-input-adapter.service';
import { GameRuntimeService } from '../game-runtime.service';
import { FactoryProblemsService } from '../factory-problems/factory-problems.service';
import { ProblemsListComponent } from '../factory-problems/problems-list/problems-list.component';
import { weatherLabel } from './weather-label';

/** Always-visible glance information: machine alerts, weather and the day clock. */
@Component({
  imports: [NgOptimizedImage, ProblemsListComponent],
  selector: 'app-status-strip',
  templateUrl: './status-strip.component.html',
  styleUrl: './status-strip.component.scss',
  host: {
    '(keydown.escape)': 'escape($event)',
    '(focusout)': 'leave($event)',
  },
})
export class StatusStripComponent {
  private readonly runtime = inject(GameRuntimeService);
  private readonly inputAdapter = inject(UiInputAdapterService, { optional: true });
  private readonly problems = inject(FactoryProblemsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly alertButton = viewChild.required<ElementRef<HTMLButtonElement>>('alertButton');
  /** The problems list opens only when the player asks for it. */
  public readonly problemsOpen = signal(false);

  public readonly alertCount = this.problems.count;
  public readonly alertLabel = computed(() => {
    const count = this.alertCount();
    return count === 1 ? '1 problem needs attention' : `${count} problems need attention`;
  });

  private readonly tick = computed(() => this.runtime.world()?.tick ?? 0);
  public readonly clock = computed(() => {
    const clock = dayClock(this.tick());
    // Ten-minute steps keep the readout calm while the short day runs.
    const minute = Math.floor(clock.minute / 10) * 10;
    return {
      ...clock,
      text: `${String(clock.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  });
  public readonly weather = computed(() => {
    const weather = this.runtime.world()?.factory?.environment?.weather;
    if (!weather) return null;
    return weatherLabel(weather, this.tick());
  });
  public readonly alertIcon = computed(() =>
    this.alertCount() ? 'assets/ui/kit/v1/hud-alert.svg' : 'assets/ui/kit/v1/hud-clear-ok.svg',
  );
  public readonly weatherIcon = computed(() => {
    const kind = this.weather()?.kind ?? 'clear';
    const name = kind === 'clear' ? (this.clock().daytime ? 'clear-day' : 'clear-night') : kind;
    return `assets/ui/kit/v1/weather-${name}.svg`;
  });

  public toggleProblems(): void {
    this.problemsOpen.update((open) => !open);
  }

  public closeProblems(returnFocus = false): void {
    if (!this.problemsOpen()) return;
    this.problemsOpen.set(false);
    if (returnFocus) this.alertButton().nativeElement.focus();
  }

  /** Escape closes an open list first, before the game handles the key. */
  public escape(event: Event): void {
    if (!this.problemsOpen()) return;
    event.preventDefault();
    this.closeProblems(true);
  }

  /** Focus moving to the world or another panel closes the list. */
  public leave(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !this.element.nativeElement.contains(next)) this.closeProblems();
  }

  public openMenu(): void {
    this.inputAdapter?.openMenu();
  }
}
