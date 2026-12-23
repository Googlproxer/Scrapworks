import type { EntityData, SimulationSnapshot } from '@contracts/simulation';
import type { NativePhysicsSnapshot } from '@contracts/physics';
import { CONSTRUCTION_GRID_NEW_GAME, requireInvariant as check } from '@contracts/simulation';
import { SAVE_SCHEMA } from '@contracts/save';
import { assertWorldDefinition } from '@contracts/world';
import { authoredMapKey } from '@core/authored-map';
import { packWorld } from '@core/saved-world';

/** Schema 2 stored a whole world, with its map, as one plain object. New saves are never this large. */
export const MAX_OBJECT_SAVE_BYTES = 96 * 1024 * 1024;

/** Content versions written before the 1 m construction grid. They can be exported, not played. */
export const PRE_GRID_CONTENT: ReadonlySet<string> = new Set([
  'opening-1',
  'research-1',
  'factory-1',
  'transport-1',
  'restoration-1',
]);

/** Bounded plain-data walk before cloning, migration or native reconstruction. */
export function assertObjectSave(input: unknown): void {
  const pending: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];

  const ownValue = (value: unknown, key: string): unknown =>
    value && typeof value === 'object'
      ? Object.getOwnPropertyDescriptor(value, key)?.value
      : undefined;

  const nativeBytes = ownValue(ownValue(ownValue(input, 'world'), 'physics'), 'bytes');
  const seen = new Set<object>();
  let size = 0,
    entries = 0;
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    check(depth <= 128 && ++entries <= 1000000, 'Save structure is too large or deeply nested.');
    if (typeof value === 'string') size += value.length * 2;
    else if (typeof value === 'number') {
      check(Number.isFinite(value), 'Save contains a nonfinite number.');
      size += 8;
    } else if (value && typeof value === 'object') {
      check(!seen.has(value), 'Save must contain detached, acyclic plain data.');
      seen.add(value);
      // Native snapshots are flat byte buffers. Validate their members without building
      // a pending stack the size of the physics broadphase.
      if (value === nativeBytes && Array.isArray(value)) {
        check(value.length <= 16 * 1024 * 1024, 'Save physics buffer is too large.');
        for (let index = 0; index < value.length; index++) {
          const byte = ownValue(value, String(index));
          check(
            typeof byte === 'number' && Number.isInteger(byte) && byte >= 0 && byte <= 255,
            'Invalid saved physics bytes.',
          );
        }
        check(
          Object.getOwnPropertyNames(value).length === value.length + 1,
          'Unexpected saved physics properties.',
        );
        size += value.length * 4;
        check(size <= MAX_OBJECT_SAVE_BYTES, 'Save is too large.');
        continue;
      }
      check(
        Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype,
        'Save must contain plain data.',
      );
      const keys = Object.keys(value);
      check(keys.length + entries + pending.length <= 1000000, 'Save structure is too large.');
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        check('value' in descriptor, 'Save must not contain accessors.');
        size += key.length * 2 + 8;
        pending.push({ value: descriptor.value, depth: depth + 1 });
      }
    } else check(value === null || typeof value === 'boolean', 'Save contains unsupported data.');
    check(size <= MAX_OBJECT_SAVE_BYTES, 'Save is too large.');
  }
}

interface ObjectSave {
  readonly mapKey: unknown;
  readonly world: Omit<SimulationSnapshot, 'physics'> & {
    readonly physics: Omit<NativePhysicsSnapshot, 'bytes'> & {
      readonly bytes: readonly number[];
    };
  };
}

/** Pack a schema-2 save. The simulation still validates the whole world when it is loaded. */
export function packObjectSave(input: unknown): unknown {
  assertObjectSave(input);
  const { world, ...metadata } = input as ObjectSave;
  check(world && typeof world === 'object', 'Missing saved world.');
  check(world.version !== 3, CONSTRUCTION_GRID_NEW_GAME);
  assertWorldDefinition(world.definition);
  check(
    authoredMapKey(world.definition) === metadata.mapKey,
    'Save authored-map metadata disagrees with its world.',
  );
  check(
    Array.isArray(world.entities) &&
      world.entities.every((entity: EntityData | null) => !!entity && typeof entity === 'object'),
    'Missing saved entities.',
  );
  check(world.resources && typeof world.resources === 'object', 'Missing saved resources.');
  const { physics } = world;
  check(
    physics?.format === 3 && physics.engine === 'rapier3d' && Array.isArray(physics.bytes),
    'Unsupported save physics version.',
  );
  return {
    ...metadata,
    schema: SAVE_SCHEMA,
    world: packWorld({ ...world, physics: { ...physics, bytes: Uint8Array.from(physics.bytes) } }),
  };
}
