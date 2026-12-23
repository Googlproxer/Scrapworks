import RAPIER from '@dimforge/rapier3d-compat';
import type { NativePhysicsSnapshot } from '../../src/contracts/physics.ts';
import type { SimulationSnapshot } from '../../src/contracts/simulation.ts';

await RAPIER.init();

/**
 * The same motion as engine-owned bytes, which is how saves held it before physics format 4. Those
 * also held every static collider, but nothing reads them any more.
 */
export function nativePhysics({
  physics,
  entities,
  resources,
}: Pick<SimulationSnapshot, 'physics' | 'entities' | 'resources'>): NativePhysicsSnapshot {
  if (physics.format === 3) return physics;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const bodyIds = [`player:${resources.playerId}`];
    const { x, y, z } = physics.player;
    world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z));
    for (const { id, kind, transform } of entities) {
      if (kind !== 'body' && kind !== 'vehicle') continue;
      bodyIds.push(`${kind === 'body' ? 'entity' : 'vehicle'}:${id}`);
      const { position } = transform!;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(position.x, position.y, position.z)
          .setRotation(transform!.rotation!),
      );
      const motion = physics.moving.find((candidate) => candidate.id === id);
      if (motion) {
        body.setLinvel(motion.linear, true);
        body.setAngvel(motion.angular, true);
      } else body.sleep();
    }
    return {
      format: 3,
      engine: physics.engine,
      engineVersion: physics.engineVersion,
      bytes: world.takeSnapshot(),
      bodyIds,
      verticalVelocity: physics.verticalVelocity,
    };
  } finally {
    world.free();
  }
}
