import type {
  CollisionShape,
  DepositDefinition,
  GridDefinition,
  WorldPosition,
} from '@contracts/world';
import { entityCollider, type WorldCollider } from '@core/world-collision';

/**
 * What a deposit's model blocks: its solid middle, which fills the one-metre cell that extractors
 * claim. Small stones around the edge can be walked over, so the cells beside it stay clear. It is
 * tall enough that a buggy cannot climb it, even on the low deposits.
 */
export const DEPOSIT_COLLISION = {
  shape: 'cylinder',
  radius: 0.5,
  height: 0.6,
} as const satisfies CollisionShape;

/**
 * Deposits collide by their model, not by the shape authored in the map. The authored shape belongs
 * to the map's identity, so changing that one would end every save.
 */
export function depositCollider(grid: GridDefinition, deposit: DepositDefinition): WorldCollider {
  return entityCollider(grid, { ...deposit, collision: DEPOSIT_COLLISION });
}

/**
 * Metres along the ground to the nearest part of a deposit's solid middle, as reach is measured to
 * buildings and vehicles. A deposit's own position is its footprint's first cell, which on a
 * two-metre grid can be more than a metre away from what the player sees.
 */
export function depositDistance(
  grid: GridDefinition,
  deposit: DepositDefinition,
  from: Pick<WorldPosition, 'x' | 'z'>,
): number {
  const { center } = depositCollider(grid, deposit);
  return Math.max(0, Math.hypot(center.x - from.x, center.z - from.z) - DEPOSIT_COLLISION.radius);
}
