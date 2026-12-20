import type { SimulationSnapshot } from '../../src/contracts/simulation';
import { WorldPhysics } from '../../src/simulation/physics/world-physics';
import { staticColliders } from '../../src/simulation/physics/collision-definitions';

/** Test setup only: physical edits define a new initial world, never a continuation. */
export function rebuildPhysics(snapshot: SimulationSnapshot): void {
  const player = snapshot.entities.find((entity) => entity.kind === 'player');
  if (!player?.transform) throw new Error('Missing fixture player');
  const physics = new WorldPhysics(snapshot.definition, player.id, player.transform.position);
  try {
    physics.syncStatic(
      staticColliders(
        snapshot.definition,
        snapshot.entities.flatMap((entity) => (entity.building ? [entity.building] : [])),
        snapshot.definition.deposits.map((deposit) => {
          const entity = snapshot.entities.find((candidate) => candidate.id === deposit.id);
          return {
            ...deposit,
            position: entity?.transform?.position ?? deposit.position,
            quantity: entity?.deposit?.quantity ?? 0,
          };
        }),
      ),
    );
    physics.syncBodies(
      snapshot.entities.flatMap((entity) => (entity.physics ? [entity.physics] : [])),
    );
    physics.syncVehicles(
      snapshot.entities.flatMap((entity) =>
        entity.vehicle && entity.transform?.rotation
          ? [
              {
                id: entity.id,
                model: entity.vehicle.model,
                position: entity.transform.position,
                rotation: entity.transform.rotation,
              },
            ]
          : [],
      ),
    );
    snapshot.physics = physics.capture();
  } finally {
    physics.dispose();
  }
}
