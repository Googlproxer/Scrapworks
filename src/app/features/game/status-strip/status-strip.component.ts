import { Component, computed, inject, linkedSignal, output } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { dayClock } from '@content/factory';
import { UiInputAdapterService } from '@app/features/ui/ui-input-adapter.service';
import { GameRuntimeService } from '../game-runtime.service';
import { NO_ALERTS, settleAlerts } from './settled-alerts';
import { weatherLabel } from './weather-label';

/** Always-visible glance information: machine alerts, weather and the day clock. */
@Component({
  imports: [NgOptimizedImage],
  selector: 'app-status-strip',
  templateUrl: './status-strip.component.html',
  styleUrl: './status-strip.component.scss',
})
export class StatusStripComponent {
  private readonly runtime = inject(GameRuntimeService);
  private readonly inputAdapter = inject(UiInputAdapterService, { optional: true });
  public readonly openAlerts = output();

  private readonly tracked = linkedSignal<
    ReturnType<GameRuntimeService['world']>,
    typeof NO_ALERTS
  >({
    source: () => this.runtime.world(),
    computation: (world, previous) =>
      world?.factory
        ? settleAlerts(previous?.value ?? NO_ALERTS, world.factory.alerts ?? [], world.tick)
        : NO_ALERTS,
  });
  public readonly alertCount = computed(() => this.tracked().settled.length);
  public readonly alertLabel = computed(() => {
    const count = this.alertCount();
    return count === 1 ? '1 machine needs attention' : `${count} machines need attention`;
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

  public openMenu(): void {
    this.inputAdapter?.openMenu();
  }
}
