import {
  OBJECT_SAVE_SCHEMA,
  SAVE_SCHEMA,
  type SavedRegion,
  type SaveMetadata,
} from '@contracts/save';
import type { EntityData, WorldResources } from '@contracts/simulation';
import { SAVED_REGION_METRES } from '@core/saved-world';
import { unpackData } from '@core/packed-data';
import { decodeMetadata, decodeSave } from '../../../persistence/save-codec';

/** A separately stored piece of a save. `bytes` is unknown for saves from before the binary format. */
export interface SavePart {
  readonly name: string;
  readonly bytes: number | null;
  readonly entities: number | null;
  /** Why the piece cannot be read, if it cannot. */
  readonly problem: string | null;
}

/**
 * Everything that could be read from a save. The game refuses a save with anything wrong in it; this
 * keeps going, so that a save the game refuses can still be looked at.
 */
export interface InspectedSave {
  /** Where it came from, in the reader's terms. */
  readonly source: string;
  /** Absent when the save's own description of itself is damaged. */
  readonly metadata: SaveMetadata | null;
  readonly worldVersion: number | null;
  readonly parts: readonly SavePart[];
  readonly entities: readonly EntityData[];
  readonly player: EntityData | null;
  readonly resources: Partial<WorldResources>;
  /** Problems with the file itself, as opposed to the factory inside it. */
  readonly problems: readonly string[];
  /** The whole save, unpacked, for browsing and for a readable copy. */
  readonly contents: Readonly<Record<string, unknown>>;
}

type PlainRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is PlainRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array);

export const messageOf = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : 'Unknown problem.';

const isEntity = (value: unknown): value is EntityData =>
  isRecord(value) && typeof value['id'] === 'string' && typeof value['kind'] === 'string';

class SaveReader {
  public readonly parts: SavePart[] = [];
  public readonly problems: string[] = [];
  public readonly entities: EntityData[] = [];

  /** Unpack one piece, noting its size and any damage. */
  public unpack(name: string, bytes: unknown, entities: number | null = null): unknown {
    let value: unknown;
    let problem: string | null = null;
    if (!(bytes instanceof Uint8Array)) problem = 'Missing.';
    else
      try {
        value = unpackData(bytes);
      } catch (error) {
        problem = messageOf(error);
      }
    const size = bytes instanceof Uint8Array ? bytes.length : null;
    this.parts.push({ name, bytes: size, entities, problem });
    if (problem) this.problems.push(`${name} cannot be read: ${problem}`);
    return value;
  }

  public add(name: string, value: unknown, expected?: number): void {
    if (value === undefined) return;
    const list = Array.isArray(value) ? (value as unknown[]) : [];
    const readable = list.filter(isEntity);
    for (const entity of readable) this.entities.push(entity);
    const unreadable = Math.max(expected ?? 0, list.length) - readable.length;
    if (!Array.isArray(value) || unreadable > 0)
      this.problems.push(
        Array.isArray(value)
          ? `${name} has ${unreadable} missing or unreadable things.`
          : `${name} does not hold a list of things.`,
      );
  }
}

function regionName({ column, row }: PlainRecord | SavedRegion): string {
  const x = Number(column) * SAVED_REGION_METRES;
  const z = Number(row) * SAVED_REGION_METRES;
  return `Map square at ${x}, ${z}`;
}

/**
 * Read a save from its envelope: from a backup file, or from what the browser stores.
 * `problems` are any already found while fetching it.
 */
export function inspectSave(
  envelope: unknown,
  source: string,
  problems: readonly string[] = [],
): InspectedSave {
  if (!isRecord(envelope)) throw new Error('This is not a Scrapworks save.');
  const { world: stored, ...description } = envelope;
  const world = isRecord(stored) ? stored : {};
  const reader = new SaveReader();
  reader.problems.push(...problems);
  let metadata: SaveMetadata | null = null;
  try {
    metadata = decodeMetadata(description);
  } catch (error) {
    reader.problems.push(`The save's description is damaged: ${messageOf(error)}`);
  }

  let player: unknown;
  let resources: unknown;
  let physics: unknown;
  let extra: PlainRecord = {};
  if (envelope['schema'] === OBJECT_SAVE_SCHEMA) {
    ({ resources, physics } = world);
    reader.add('The saved world', world['entities'] ?? null);
    const playerId = isRecord(resources) ? resources['playerId'] : undefined;
    player = reader.entities.find((entity) => entity.id === playerId);
  } else {
    if (envelope['schema'] !== SAVE_SCHEMA)
      reader.problems.push(`Save format ${String(envelope['schema'])} is not one this page knows.`);
    player = reader.unpack('Player', world['player'], 1);
    if (isEntity(player)) reader.entities.push(player);
    resources = reader.unpack('World totals and connections', world['resources']);
    physics = reader.unpack('Physics', world['physics']);
    const regions = Array.isArray(world['regions']) ? (world['regions'] as unknown[]) : [];
    if (!Array.isArray(world['regions']))
      reader.problems.push('The saved map squares are missing.');
    for (const region of regions.filter(isRecord)) {
      const count = Number.isSafeInteger(region['entities']) ? Number(region['entities']) : null;
      const name = regionName(region);
      reader.add(name, reader.unpack(name, region['bytes'], count), count ?? undefined);
    }
    extra = { mapSquares: regions.length };
  }

  // The same first check the game makes. It says little new once a damaged part has been named.
  if (!reader.problems.length)
    try {
      decodeSave(envelope);
    } catch (error) {
      reader.problems.push(`The game would refuse this save: ${messageOf(error)}`);
    }

  return {
    source,
    metadata,
    worldVersion: typeof world['version'] === 'number' ? world['version'] : null,
    parts: reader.parts,
    entities: reader.entities,
    player: isEntity(player) ? player : null,
    resources: isRecord(resources) ? resources : {},
    problems: reader.problems,
    contents: {
      ...description,
      world: {
        version: world['version'],
        ...extra,
        player,
        resources,
        physics,
        entities: reader.entities.filter((entity) => entity !== player),
      },
    },
  };
}

/** Byte lists, which old saves hold as very long arrays of numbers, are described by their length. */
export const isByteList = (value: unknown): value is Uint8Array | number[] =>
  value instanceof Uint8Array ||
  (Array.isArray(value) &&
    value.length > 1024 &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte < 256));

/** A copy of the save that a person or a script can read. The game cannot load it. */
export function readableCopy(save: InspectedSave): string {
  return JSON.stringify(
    save.contents,
    (_key, value: unknown) =>
      isByteList(value) ? `${value.length.toLocaleString('en')} bytes` : value,
    2,
  );
}
