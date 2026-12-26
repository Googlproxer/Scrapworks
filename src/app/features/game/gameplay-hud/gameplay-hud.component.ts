import { Component, computed, inject, signal } from '@angular/core';
import { environment } from '@environments/environment';
import { injectControlPrompts } from '../../controls/control-prompts';
import { InputPromptComponent } from '../../controls/input-prompt/input-prompt.component';
import { ControllerCursorComponent } from '../controller-cursor/controller-cursor.component';
import { ControlsOverlayComponent } from '../controls-overlay/controls-overlay.component';
import { DeconstructionWarningComponent } from '../deconstruction-warning/deconstruction-warning.component';
import { GameRuntimeService } from '../game-runtime.service';
import { PlaceableToolbarComponent } from '../placeable-toolbar/placeable-toolbar.component';

@Component({
  selector: 'app-gameplay-hud',
  imports: [
    InputPromptComponent,
    PlaceableToolbarComponent,
    ControllerCursorComponent,
    ControlsOverlayComponent,
    DeconstructionWarningComponent,
  ],
  templateUrl: './gameplay-hud.component.html',
  styleUrl: './gameplay-hud.component.scss',
})
export class GameplayHudComponent {
  protected readonly runtime = inject(GameRuntimeService);
  private readonly prompts = injectControlPrompts();
  protected readonly developer = !!environment.dev;
  /** Pinned open from the on-screen button, for pointer, touch and assistive-technology users. */
  protected readonly controlsPinned = signal(false);
  protected readonly controlsVisible = computed(
    () => this.controlsPinned() || this.runtime.controlsHelpHeld(),
  );
  protected readonly helpInputs = computed(() => this.prompts.gameplayInputs('controlsHelp'));
  protected readonly kitInputs = computed(() => this.prompts.gameplayInputs('inventory'));
}
