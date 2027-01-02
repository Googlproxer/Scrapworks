import type { CollisionShape, DepositDefinition, GridDefinition } from '@contracts/world';
import { entityCollider, type WorldCollider } from '@core/world-collision';

/**
 * What a deposit's model blocks: its solid middle, which fills the one-metre cell that extractors
 * claim. Small stones around the edge can be walked over, so the cells beside it stay clear. It is
 * tall enough that a buggy cannot climb it, even on the low deposits.
 */
export const DEPOSIT_COLLISION: CollisionShape = { shape: 'cylinder', radius: 0.5, height: 0.6 };

/**
 * Deposits collide by their model, not by the shape authored in the map. The authored shape belongs
 * to the map's identity, so changing that one would end every save.
 */
export function depositCollider(grid: GridDefinition, deposit: DepositDefinition): WorldCollider {
  return entityCollider(grid, { ...deposit, collision: DEPOSIT_COLLISION });
}
