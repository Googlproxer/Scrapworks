import {
  OBJECT_SAVE_SCHEMA,
  SAVE_SCHEMA,
  type SavedWorld,
  type SaveKind,
  type SaveMetadata,
  type SaveSnapshot,
} from '@contracts/save';
import { RAPIER_VERSION } from '@contracts/physics';
import {
  MODULAR_GRID_SNAPSHOT_VERSION,
  LANDSCAPE_SNAPSHOT_VERSION,
  requireInvariant as check,
} from '@contracts/simulation';
import { openingCatalogue } from '@content/opening';
import { migrateEnvelope } from './save-migrations';

/** Packed size of one world. A million belts and their physics need about 135 MB. */
export const MAX_SAVE_BYTES = 512 * 1024 * 1024;

const metadataKeys = [
  'schema',
  'slot',
  'runId',
  'name',
  'kind',
  'sequence',
  'previousToken',
  'recoveredFrom',
  'origin',
  'worldId',
  'mapKey',
  'contentVersion',
  'physicsVersion',
  'savedAt',
  'token',
  'tick',
] as const;

/** A small test map is its own key; a landscape uses a short hash. */
const MAX_MAP_KEY = 16 * 1024 * 1024;

const MAX_FAULT = 500;

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  check(
    !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype,
    'Save must contain plain data.',
  );
  check(
    Object.keys(value).every((key) => keys.includes(key)),
    'Unknown save field.',
  );
  return value as Record<string, unknown>;
}

const id = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256;

const nullableId = (value: unknown) => value === null || id(value);

export function saveSlot(runId: string, kind: SaveKind): string {
  return `${runId}/${kind}`;
}

export function saveMetadata(save: SaveMetadata): SaveMetadata {
  return {
    ...(Object.fromEntries(metadataKeys.map((key) => [key, save[key]])) as unknown as SaveMetadata),
    ...(save.fault === undefined ? {} : { fault: save.fault }),
  };
}

/** Metadata validation never reads a payload, so damaged heads remain recoverable/deletable. */
export function decodeMetadata(value: unknown): SaveMetadata {
  check(
    !!value && typeof value === 'object' && !Array.isArray(value),
    'Invalid revision metadata.',
  );
  const m = value as SaveMetadata;
  check(
    m.schema === SAVE_SCHEMA || m.schema === OBJECT_SAVE_SCHEMA,
    'Unsupported save format. Compatibility starts with Milestone 9.',
  );
  check(
    [m.runId, m.worldId, m.token, m.contentVersion, m.physicsVersion].every(id),
    'Invalid save identity.',
  );
  check(m.kind === 'manual' || m.kind === 'auto', 'Invalid save kind.');
  check(m.slot === saveSlot(m.runId, m.kind), 'Invalid save slot.');
  check(
    typeof m.name === 'string' && m.name.trim().length > 0 && m.name.length <= 80,
    'Run name must contain 1–80 characters.',
  );
  check(
    Number.isSafeInteger(m.sequence) &&
      m.sequence > 0 &&
      Number.isSafeInteger(m.tick) &&
      m.tick >= 0,
    'Invalid revision sequence or tick.',
  );
  check(
    nullableId(m.previousToken) && nullableId(m.recoveredFrom) && m.previousToken !== m.token,
    'Invalid revision provenance.',
  );
  check(
    m.origin === null ||
      (!!m.origin &&
        typeof m.origin === 'object' &&
        id(m.origin.runId) &&
        id(m.origin.token) &&
        Object.keys(m.origin).every((k) => ['runId', 'token'].includes(k))),
    'Invalid import provenance.',
  );
  check(
    typeof m.savedAt === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(m.savedAt) &&
      Number.isFinite(Date.parse(m.savedAt)),
    'Invalid save date.',
  );
  check(
    typeof m.mapKey === 'string' && m.mapKey.length > 0 && m.mapKey.length <= MAX_MAP_KEY,
    'Invalid authored-map identity.',
  );
  check(
    m.fault === undefined || (typeof m.fault === 'string' && m.fault.length <= MAX_FAULT),
    'Invalid save check result.',
  );
  return structuredClone(saveMetadata(m));
}

function decodeWorld(value: unknown, m: SaveMetadata): SavedWorld {
  const world = record(value, [
    'version',
    'contentVersion',
    'physicsVersion',
    'worldId',
    'mapKey',
    'tick',
    'player',
    'resources',
    'physics',
    'regions',
  ]) as unknown as SavedWorld;
  check(
    (world.version === MODULAR_GRID_SNAPSHOT_VERSION ||
      world.version === LANDSCAPE_SNAPSHOT_VERSION) &&
      openingCatalogue(m.contentVersion) !== undefined &&
      world.contentVersion === m.contentVersion,
    'Unsupported save content or world version.',
  );
  check(
    world.worldId === m.worldId && world.tick === m.tick,
    'Save metadata disagrees with its world.',
  );
  check(world.mapKey === m.mapKey, 'Save authored-map metadata disagrees with its world.');
  check(
    world.physicsVersion === RAPIER_VERSION && m.physicsVersion === RAPIER_VERSION,
    'Unsupported save physics version.',
  );
  check(Array.isArray(world.regions), 'Missing saved map regions.');
  let size = 0;
  for (const bytes of [
    world.player,
    world.resources,
    world.physics,
    ...world.regions.map((value: unknown) => {
      const region = record(value, ['column', 'row', 'entities', 'bytes']);
      check(
        Number.isSafeInteger(region['column']) &&
          Number.isSafeInteger(region['row']) &&
          Number.isSafeInteger(region['entities']) &&
          Number(region['entities']) > 0,
        'Invalid saved map region.',
      );
      return region['bytes'];
    }),
  ]) {
    check(bytes instanceof Uint8Array && bytes.length > 0, 'Missing saved world data.');
    size += bytes.length;
  }
  check(size <= MAX_SAVE_BYTES, 'Save is too large.');
  return world;
}

/**
 * Host gate for the envelope. The packed world stays packed: the simulation worker unpacks it and
 * runs full gameplay and native validation before anything uses it.
 */
export function decodeSave(input: unknown): SaveSnapshot {
  const save = record(migrateEnvelope(input), [...metadataKeys, 'fault', 'world']);
  const metadata = decodeMetadata(save);
  return { ...metadata, world: decodeWorld(save['world'], metadata) };
}

export function createSave(
  world: SavedWorld,
  runId: string,
  token: string,
  savedAt: string,
  options: Partial<
    Pick<
      SaveMetadata,
      'kind' | 'name' | 'sequence' | 'previousToken' | 'recoveredFrom' | 'origin' | 'fault'
    >
  > = {},
): SaveSnapshot {
  const kind = options.kind ?? 'manual';
  return decodeSave({
    schema: SAVE_SCHEMA,
    slot: saveSlot(runId, kind),
    runId,
    token,
    savedAt,
    name: options.name ?? 'Untitled run',
    kind,
    sequence: options.sequence ?? 1,
    previousToken: options.previousToken ?? null,
    recoveredFrom: options.recoveredFrom ?? null,
    origin: options.origin ?? null,
    worldId: world.worldId,
    mapKey: world.mapKey,
    contentVersion: world.contentVersion,
    physicsVersion: world.physicsVersion,
    tick: world.tick,
    ...(options.fault === undefined ? {} : { fault: options.fault.slice(0, MAX_FAULT) }),
    world,
  });
}
