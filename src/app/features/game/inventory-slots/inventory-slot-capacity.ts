import type { ItemStack } from '@contracts/simulation';

export function inventorySpace(
  slots: readonly (Readonly<ItemStack> | null)[],
  item: string,
  stackLimit: number,
): number {
  return slots.reduce((space, slot) => {
    if (slot === null) return space + stackLimit;
    if (slot.item === item) return space + Math.max(0, stackLimit - slot.quantity);
    return space;
  }, 0);
}
