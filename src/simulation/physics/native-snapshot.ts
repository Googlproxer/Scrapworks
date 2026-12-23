import type { BodyMotion, NativePhysicsSnapshot, PhysicsSnapshot } from '@contracts/physics';
import { requireInvariant as check } from '@contracts/simulation';
import { bodyMotion, plainVector, RAPIER } from './rapier';

/**
 * Read how things moved from a save made before physics format 4. Only the version of the engine
 * that wrote the bytes can read them.
 */
export function readNativeSnapshot(
  { bytes, bodyIds, engine, engineVersion, verticalVelocity }: NativePhysicsSnapshot,
  playerId: string,
): PhysicsSnapshot {
  // Rapier returns nothing for damaged bytes, although its type leaves that out.
  const world = RAPIER.World.restoreSnapshot(bytes) as RAPIER.World | null;
  check(world, 'Invalid Rapier snapshot bytes');
  try {
    let index = 0;
    let player: PhysicsSnapshot['player'] | undefined;
    const moving: BodyMotion[] = [];
    world.forEachRigidBody((body) => {
      const key = bodyIds[index++];
      check(key, 'Physics snapshot population mismatch');
      if (key === `player:${playerId}`) player = plainVector(body.translation());
      const id = /^(?:entity|vehicle):(.*)$/.exec(key)?.[1];
      const motion = id && bodyMotion(id, body);
      if (motion) moving.push(motion);
    });
    check(index === bodyIds.length, 'Physics snapshot population mismatch');
    check(player, 'Missing physics player');
    return { format: 4, engine, engineVersion, player, verticalVelocity, moving };
  } finally {
    world.free();
  }
}
