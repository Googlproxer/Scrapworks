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

export const CRAFT_MULTIPLIER_HINT = 'Shift ×5 · Ctrl ×10 · both ×50';
