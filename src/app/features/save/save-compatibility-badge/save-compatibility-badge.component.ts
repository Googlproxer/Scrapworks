import { Component, computed, input } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import type { SaveCompatibility } from '../../../../persistence/save-compatibility';

const ICONS: Partial<Record<SaveCompatibility['state'], string>> = {
  ready: 'assets/ui/kit/v1/hud-clear-ok.svg',
  faulty: 'assets/ui/kit/v1/hud-alert.svg',
  'new-game': 'assets/ui/kit/v1/hud-alert.svg',
};

/** One-line verdict on whether a saved revision works with this version, plus its explanation. */
@Component({
  imports: [NgOptimizedImage],
  selector: 'app-save-compatibility-badge',
  templateUrl: './save-compatibility-badge.component.html',
  styleUrl: './save-compatibility-badge.component.scss',
})
export class SaveCompatibilityBadgeComponent {
  private static nextId = 0;
  public readonly id = `save-compatibility-${++SaveCompatibilityBadgeComponent.nextId}`;
  public readonly verdict = input<SaveCompatibility | null>(null);
  /** Shown in the badge while no revision is chosen, so the row keeps its place. */
  public readonly emptyLabel = input('No save selected');
  public readonly emptyDetail = input('');
  public readonly icon = computed(() => {
    const verdict = this.verdict();
    return verdict ? (ICONS[verdict.state] ?? null) : null;
  });
}
