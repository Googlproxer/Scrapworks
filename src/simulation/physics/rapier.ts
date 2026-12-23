import RAPIER from '@dimforge/rapier3d-compat';
import { RAPIER_VERSION, type BodyMotion } from '@contracts/physics';
import type { WorldPosition } from '@contracts/world';

// Module readiness precedes construction of any simulation. Fixed steps remain synchronous.
// The compat distribution embeds WASM, so worker URLs work under non-root deployments
// without a CDN, runtime fetch, extra worker, or a second asset-publication mechanism.
await RAPIER.init();
if (RAPIER.version() !== RAPIER_VERSION) throw new Error('Unexpected Rapier runtime version');

export { RAPIER };

export const PHYSICS_ENGINE_VERSION = RAPIER_VERSION;

/** Rapier returns instances of its own classes, which a save cannot hold. */
export const plainVector = ({ x, y, z }: RAPIER.Vector): WorldPosition => ({ x, y, z });

/** How a body moves, or nothing if it is at rest. */
export function bodyMotion(id: string, body: RAPIER.RigidBody): BodyMotion | null {
  const linear = plainVector(body.linvel());
  const angular = plainVector(body.angvel());
  const moves = [linear, angular].some(({ x, y, z }) => x !== 0 || y !== 0 || z !== 0);
  return moves ? { id, linear, angular } : null;
}
