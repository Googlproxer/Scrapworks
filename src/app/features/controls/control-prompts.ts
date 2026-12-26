import { computed, inject, type Signal } from '@angular/core';
import {
  defaultProfile,
  type BindingProfile,
  type ButtonControl,
  type Context,
  type ControllerType,
  type Vector2Binding,
} from '@contracts/input';
import { GameRuntimeService } from '../game/game-runtime.service';
import { BindingLabels, type InputName } from './binding-labels.service';

type Actions<C extends Context> = keyof BindingProfile['contexts'][C];
export type GameplayAction = Actions<'gameplay'>;
export type UiAction = Actions<'ui'>;

/** Actions a controller performs with its contextual button unless the player binds their own. */
const CONTEXTUAL: Partial<Record<GameplayAction, GameplayAction>> = {
  salvage: 'act',
  confirm: 'act',
  interact: 'act',
};

function onController(binding: ButtonControl | Vector2Binding): boolean {
  if ('device' in binding) return binding.device === 'gamepad';
  return binding.kind === 'stick2d' || binding.up.device === 'gamepad';
}

export interface ControlPrompts {
  /** The controller family in the player's hands, or null for keyboard and mouse. */
  readonly controller: Signal<ControllerType | null>;
  /** Names what triggers a gameplay action on the device in use. */
  gameplay(action: GameplayAction): string;
  /** Names what triggers a menu action on the device in use. */
  ui(action: UiAction): string;
  /** The same inputs with their icons, for `app-input-prompt`. */
  gameplayInputs(action: GameplayAction): readonly InputName[];
  uiInputs(action: UiAction): readonly InputName[];
}

/** Names only the controls of the device the player is using. Call in an injection context. */
export function injectControlPrompts(): ControlPrompts {
  const runtime = inject(GameRuntimeService, { optional: true });
  const labels = inject(BindingLabels);
  const controller = computed(() => runtime?.activeController?.() ?? null);
  const contexts = computed(() => (runtime?.settings?.profile() ?? defaultProfile).contexts);

  const inputs = (bindings: readonly (ButtonControl | Vector2Binding)[]) => {
    const type = controller();
    return bindings
      .filter((binding) => onController(binding) === (type !== null))
      .flatMap((binding) => labels.inputs(binding, type ?? 'xbox'));
  };

  const orAction = (found: readonly InputName[], action: string): readonly InputName[] =>
    found.length ? found : [{ name: labels.action(action), icon: null }];

  const gameplayInputs = (action: GameplayAction) => {
    const { gameplay } = contexts();
    const own = inputs(gameplay[action]);
    const alternative = controller() && CONTEXTUAL[action];
    return orAction(own.length || !alternative ? own : inputs(gameplay[alternative]), action);
  };

  const uiInputs = (action: UiAction) => orAction(inputs(contexts().ui[action]), action);

  const names = (found: readonly InputName[]) => found.map(({ name }) => name).join(' / ');

  return {
    controller,
    gameplay: (action) => names(gameplayInputs(action)),
    ui: (action) => names(uiInputs(action)),
    gameplayInputs,
    uiInputs,
  };
}
