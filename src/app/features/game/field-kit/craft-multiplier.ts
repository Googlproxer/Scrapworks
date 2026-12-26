import type { InputName } from '../../controls/binding-labels.service';
import type { ControlPrompts } from '../../controls/control-prompts';

/**
 * One click crafts one unit. Shift makes 5, Ctrl (or ⌘) makes 10 and both make 50,
 * matching the multipliers the old batch stepper used.
 */
export function craftMultiplier(
  event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): number {
  const control = event.ctrlKey || event.metaKey;
  if (control) return event.shiftKey ? 50 : 10;
  return event.shiftKey ? 5 : 1;
}

/** The held keys for 5 and 10 units, or the controller buttons that stand in for them. */
export function craftMultiplierInputs(prompts: ControlPrompts): {
  readonly five: readonly InputName[];
  readonly ten: readonly InputName[];
} {
  return prompts.controller()
    ? { five: prompts.uiInputs('quickModifier'), ten: prompts.uiInputs('bulkModifier') }
    : { five: [{ name: 'Shift', icon: null }], ten: [{ name: 'Ctrl', icon: null }] };
}
