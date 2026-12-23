import type { SimulationSnapshot } from '../../src/contracts/simulation.ts';
import { OBJECT_SAVE_SCHEMA, type SaveMetadata } from '../../src/contracts/save.ts';
import { authoredMapKey } from '../../src/core/authored-map.ts';
import { RAPIER_VERSION, type NativePhysicsSnapshot } from '../../src/contracts/physics.ts';
import { nativePhysics } from './native-physics.ts';

/** A world as schema 2 stored it: plain JSON-safe data, with native physics as a number list. */
export type ObjectSaveWorld = Omit<SimulationSnapshot, 'physics'> & {
  physics: Omit<NativePhysicsSnapshot, 'bytes'> & { readonly bytes: readonly number[] };
};

export type ObjectSave = SaveMetadata & { readonly world: ObjectSaveWorld };

/**
 * A save from before the binary format. Browser scripts seed these because they are plain JSON, and
 * the game upgrades them as it reads them. The owning test still runs production validators.
 */
export function objectSaveFixture(
  world: SimulationSnapshot | ObjectSaveWorld,
  runId = 'fixture-run',
  token = 'fixture-token',
  savedAt = '2026-11-09T00:00:00.000Z',
): ObjectSave {
  const physics =
    'bytes' in world.physics ? world.physics : nativePhysics(world as SimulationSnapshot);
  return {
    schema: OBJECT_SAVE_SCHEMA,
    slot: `${runId}/manual`,
    runId,
    token,
    savedAt,
    name: 'Fixture run',
    kind: 'manual',
    sequence: 1,
    previousToken: null,
    recoveredFrom: null,
    origin: null,
    worldId: world.definition.id,
    mapKey: authoredMapKey(world.definition),
    contentVersion: world.contentVersion,
    physicsVersion: RAPIER_VERSION,
    tick: world.resources.tick,
    world: { ...world, physics: { ...physics, bytes: Array.from(physics.bytes) } },
  };
}
