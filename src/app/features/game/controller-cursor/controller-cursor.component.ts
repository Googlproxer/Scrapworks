import { Component, computed, inject } from '@angular/core';
import type { ControllerPrompt } from '@contracts/game-client';
import { injectControlPrompts } from '../../controls/control-prompts';
import { InputPromptComponent } from '../../controls/input-prompt/input-prompt.component';
import { GameRuntimeService } from '../game-runtime.service';

const VERBS: Readonly<Record<ControllerPrompt['verb'], string>> = {
  place: 'Place',
  connect: 'Connect',
  remove: 'Remove',
  inspect: 'Inspect',
  pickup: 'Pick up',
  salvage: 'Hold to salvage',
  approach: 'Move closer to salvage',
  sealed: 'Restore this land to open it',
  cargo: 'Open cargo',
  enter: 'Drive',
  leave: 'Get out',
};

/** The controller's cursor over the world, with what its buttons do at that spot. */
@Component({
  imports: [InputPromptComponent],
  selector: 'app-controller-cursor',
  templateUrl: './controller-cursor.component.html',
  styleUrl: './controller-cursor.component.scss',
})
export class ControllerCursorComponent {
  protected readonly aim = inject(GameRuntimeService).controllerAim;
  private readonly controls = injectControlPrompts();

  protected readonly prompts = computed(() => {
    const aim = this.aim();
    if (!aim) return [];
    const prompts = aim.prompts.map(({ action, verb }) => ({
      // Nothing to press yet: the player has something else to do first.
      inputs: verb === 'approach' || verb === 'sealed' ? [] : this.controls.gameplayInputs(action),
      text: VERBS[verb],
    }));
    if (aim.stick === 'camera')
      prompts.push({
        inputs: this.controls.gameplayInputs('toggleCamera'),
        text: 'Back to cursor',
      });
    return prompts;
  });
}
