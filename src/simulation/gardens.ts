import type { Garden } from '@contracts/environment';

/** Greenhouses this close together work the same garden, so nudging one does not start another. */
const SAME_GARDEN_METRES = 4;

/** The gardens with one at a working greenhouse. It is the same list when one is there already. */
export function withGarden(
  gardens: readonly Garden[],
  { x, z }: { readonly x: number; readonly z: number },
  radius: number,
): readonly Garden[] {
  const planted = gardens.some(
    (garden) =>
      garden.radius >= radius && Math.hypot(garden.x - x, garden.z - z) <= SAME_GARDEN_METRES,
  );
  return planted ? gardens : [...gardens, { id: `garden:${gardens.length}`, x, z, radius }];
}
