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

/** Names the held keys, or the controller buttons that stand in for them. */
export function craftMultiplierHint(prompts: ControlPrompts): string {
  const [five, ten] = prompts.controller()
    ? [prompts.ui('quickModifier'), prompts.ui('bulkModifier')]
    : ['Shift', 'Ctrl'];
  return `${five} ×5 · ${ten} ×10 · both ×50`;
}
