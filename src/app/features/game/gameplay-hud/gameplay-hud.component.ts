import { Component, computed, inject, signal } from '@angular/core';
import { defaultProfile } from '@contracts/input';
import { environment } from '@environments/environment';
import { BindingLabels } from '../../controls/binding-labels.service';
import { ControlsOverlayComponent } from '../controls-overlay/controls-overlay.component';
import { DeconstructionWarningComponent } from '../deconstruction-warning/deconstruction-warning.component';
import { GameRuntimeService } from '../game-runtime.service';
import { PlaceableToolbarComponent } from '../placeable-toolbar/placeable-toolbar.component';

@Component({
  selector: 'app-gameplay-hud',
  imports: [PlaceableToolbarComponent, ControlsOverlayComponent, DeconstructionWarningComponent],
  templateUrl: './gameplay-hud.component.html',
  styleUrl: './gameplay-hud.component.scss',
})
export class GameplayHudComponent {
  protected readonly runtime = inject(GameRuntimeService);
  private readonly labels = inject(BindingLabels);
  protected readonly developer = !!environment.dev;
  /** Pinned open from the on-screen button, for pointer, touch and assistive-technology users. */
  protected readonly controlsPinned = signal(false);
  protected readonly controlsVisible = computed(
    () => this.controlsPinned() || this.runtime.controlsHelpHeld(),
  );
  private readonly bindings = computed(
    () => (this.runtime.settings?.profile() ?? defaultProfile).contexts.gameplay,
  );
  protected readonly helpKey = computed(() => this.keyboardLabel('controlsHelp'));
  protected readonly kitKey = computed(() => this.keyboardLabel('inventory'));

  private keyboardLabel(action: 'controlsHelp' | 'inventory'): string {
    const binding = this.bindings()[action].find((entry) => entry.device === 'keyboard');
    return binding ? this.labels.binding(binding) : this.labels.action(action);
  }
}
