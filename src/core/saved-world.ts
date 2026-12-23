import type { SavedRegion, SavedWorld } from '../contracts/save';
import type { EntityData, SimulationSnapshot, WorldResources } from '../contracts/simulation';
import type { PhysicsSnapshot } from '../contracts/physics';
import type { WorldDefinition } from '../contracts/world';
import { authoredMapKey } from './authored-map';
import { packData, unpackData } from './packed-data';

/** Side of one saved map region. A region of single belts holds 4,096 entities. */
export const SAVED_REGION_METRES = 64;

const check: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};

type SavedSource = Omit<SimulationSnapshot, 'definition' | 'entities'> & {
  /** The authored map the world was made from. Only its identity is saved, so that is enough. */
  readonly definition: WorldDefinition | { readonly mapKey: string };
  /** Read once, in any order. Unpacking always returns entities in ID order, as a capture does. */
  readonly entities: Iterable<EntityData>;
};

const region = (metres: number): number => Math.floor(metres / SAVED_REGION_METRES);

export function packWorld(source: SavedSource): SavedWorld {
  const { definition, resources, physics } = source;
  check(source.version !== 3, 'This world is older than the binary save format.');
  const members = new Map<string, { column: number; row: number; entities: EntityData[] }>();
  let player: EntityData | undefined;
  for (const entity of source.entities) {
    if (entity.id === resources.playerId) {
      player = entity;
      continue;
    }
    const position = entity.transform?.position ?? entity.building?.position;
    check(position, 'A saved entity has no position.');
    const column = region(position.x),
      row = region(position.z),
      key = `${column},${row}`;
    let group = members.get(key);
    if (!group) members.set(key, (group = { column, row, entities: [] }));
    group.entities.push(entity);
  }
  check(player, 'A saved world has no player.');
  return {
    version: source.version,
    contentVersion: source.contentVersion,
    physicsVersion: physics.engineVersion,
    worldId: resources.worldId,
    mapKey: 'mapKey' in definition ? definition.mapKey : authoredMapKey(definition),
    tick: resources.tick,
    player: packData(player),
    resources: packData(resources),
    physics: packData(physics),
    regions: [...members.values()]
      .sort((a, b) => a.row - b.row || a.column - b.column)
      .map(({ column, row, entities }) => ({
        column,
        row,
        entities: entities.length,
        bytes: packData(entities),
      })),
  };
}

/** Every byte array of a saved world, for a transfer between threads without a copy. */
export function savedBuffers(world: SavedWorld): ArrayBuffer[] {
  return [
    world.player,
    world.resources,
    world.physics,
    ...world.regions.map((value) => value.bytes),
  ].map((bytes) => bytes.buffer as ArrayBuffer);
}

export function savedPlayer(world: SavedWorld): EntityData {
  return unpackData(world.player) as EntityData;
}

function unpackRegion(value: SavedRegion): EntityData[] {
  const entities = unpackData(value.bytes);
  check(
    Array.isArray(entities) &&
      entities.length === value.entities &&
      entities.every((entity) => !!entity && typeof entity === 'object'),
    'A saved map region does not match its entity count.',
  );
  return entities as EntityData[];
}

/**
 * Rebuild the captured world on its authored map. The bytes are checked for damage here; whether the
 * result is a valid world is for the simulation's own save validation.
 */
export function unpackWorld(world: SavedWorld, definition: WorldDefinition): SimulationSnapshot {
  check(world.mapKey === authoredMapKey(definition), 'The world map has changed since this save.');
  const entities = [savedPlayer(world)];
  for (const value of world.regions)
    for (const entity of unpackRegion(value)) entities.push(entity);
  entities.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    version: world.version,
    contentVersion: world.contentVersion,
    definition: definition as SimulationSnapshot['definition'],
    resources: unpackData(world.resources) as WorldResources,
    entities,
    physics: unpackData(world.physics) as PhysicsSnapshot,
  };
}
