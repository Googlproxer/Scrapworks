import { TitleCasePipe } from '@angular/common';
import { Component, computed, signal } from '@angular/core';
import { ENVIRONMENT_SETTINGS } from '@content/environment';
import { OpeningPanel } from '../opening-panel';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';

@Component({
  selector: 'app-environment-panel',
  imports: [TitleCasePipe, HelpHint, ItemSprite],
  templateUrl: './environment-panel.component.html',
  styleUrl: './environment-panel.component.scss',
})
export class EnvironmentPanelComponent extends OpeningPanel {
  public readonly world = this.runtime.world;
  public readonly environment = computed(() => this.world()?.factory?.environment);
  public readonly ecology = computed(() => this.environment()?.localEcology);
  public readonly habitats = {
    valley: 'Lowland valley',
    highland: 'Rocky highland',
    shoreline: 'Shoreline',
  };
  public readonly seedHealth = ENVIRONMENT_SETTINGS.seedHealth;
  public readonly ceiling = ENVIRONMENT_SETTINGS.passiveCeiling;
  public readonly healthOpen = signal(false);
  public readonly sourceRows = computed(() => {
    const env = this.environment();
    return (
      env?.sources.map((source) => ({
        ...source,
        quality:
          source.quality ??
          source.cells.reduce((n, cell) => n + env.health[cell], 0) / source.cells.length,
      })) ?? []
    ).map((source) => ({
      ...source,
      detail:
        `${source.area !== undefined ? this.seconds(source.area) + ' m²' : source.cells.length + ' lake cells'} · ` +
        `${this.seconds(source.volume)} L in lake · ` +
        `${this.seconds(source.extracted - source.consumed - source.returned)} L in infrastructure · ` +
        `${this.seconds(source.consumed)} L consumed · quality ${this.seconds(source.quality)}%`,
    }));
  });
  public readonly restoration = computed(() => {
    const env = this.environment();
    const landscape = env?.landscapeHealth;
    if (landscape) {
      const total = landscape.landArea + landscape.waterArea;
      return {
        value: landscape.restoredArea,
        total,
        label: `${Math.round(landscape.restoredArea)} / ${Math.round(total)} m²`,
      };
    }
    const total = env?.health.length ?? 0;
    return { value: env?.restored ?? 0, total, label: `${env?.restored ?? 0} / ${total} cells` };
  });
  public readonly help = computed(
    () =>
      'Health persists without support; local pollution can reduce it. Restoration spreads outward ' +
      'from operating equipment within its range. ' +
      `Land at ${this.seedHealth}% health or higher helps adjacent land recover up to ${this.ceiling}%. ` +
      'Cleaner water speeds recovery on the banks, and rain refills lakes. ' +
      'Water in dismantled infrastructure returns to its original sources.',
  );
  public readonly healthRows = computed(() => {
    const env = this.environment();
    if (!env || env.landscapeHealth) return [];
    const water = new Set(env.sources.flatMap((source) => source.cells));
    return Array.from({ length: Math.ceil(env.health.length / env.columns) }, (_, row) =>
      env.health
        .slice(row * env.columns, (row + 1) * env.columns)
        .map((health, column) => ({ health, water: water.has(row * env.columns + column) })),
    );
  });
  public readonly healthColumns = computed(() =>
    Array.from({ length: this.environment()?.columns ?? 0 }, (_, index) => index + 1),
  );

  public toggleHealth(event: Event): void {
    if (event.target instanceof HTMLDetailsElement) this.healthOpen.set(event.target.open);
  }
}
