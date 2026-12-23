import type { SimulationSnapshot } from '../../src/contracts/simulation';
import { SAVE_SCHEMA, type SaveSnapshot } from '../../src/contracts/save';
import type { WorldDefinition } from '../../src/contracts/world';
import { packWorld, unpackWorld } from '../../src/core/saved-world';
import { decodeSave } from '../../src/persistence/save-codec';
import { objectSaveFixture } from './object-save-fixture';

/** Typed envelope for isolated fixtures; the owning test still runs production validators. */
export function saveFixture(
  world: SimulationSnapshot,
  runId?: string,
  token?: string,
  savedAt?: string,
): SaveSnapshot {
  const { world: _world, ...metadata } = objectSaveFixture(world, runId, token, savedAt);
  return { ...metadata, schema: SAVE_SCHEMA, world: packWorld(world) };
}

/** The world inside a save, as the simulation worker unpacks it. */
export const openedWorld = (save: SaveSnapshot, definition: WorldDefinition): SimulationSnapshot =>
  unpackWorld(save.world, definition);

/** Put a world through a complete save and return what a load would give the simulation. */
export const savedCopy = (world: SimulationSnapshot): SimulationSnapshot =>
  openedWorld(decodeSave(saveFixture(world)), world.definition);
