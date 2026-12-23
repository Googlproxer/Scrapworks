import { Dexie } from 'dexie';
import type { SavedRegion } from '@contracts/save';
import { SAVE_DATABASE } from './indexeddb-save-repository';

/**
 * One stored revision exactly as it sits in the browser, damaged or not. Playing goes through
 * `IndexedDbSaveRepository`, which refuses anything it cannot vouch for.
 */
export interface StoredSave {
  readonly key: string;
  readonly metadata: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Open the save database for one read and close it again. No version is requested, so this can never
 * upgrade the database or hold up a game running in another tab.
 */
async function reading<T>(
  name: string,
  tables: readonly string[],
  read: (db: Dexie) => Promise<T>,
): Promise<T | undefined> {
  if (!(await Dexie.exists(name))) return undefined;
  const db = new Dexie(name);
  try {
    await db.open();
    const stored = new Set(db.tables.map((table) => table.name));
    if (!tables.every((table) => stored.has(table))) return undefined;
    return await db.transaction('r', [...tables], () => read(db));
  } finally {
    db.close();
  }
}

/** Every stored revision, in no particular order. Reads no payloads. */
export async function listStoredSaves(name: string = SAVE_DATABASE): Promise<StoredSave[]> {
  const rows = await reading(name, ['revisions'], async (db) => {
    const found: StoredSave[] = [];
    await db.table<unknown, IDBValidKey>('revisions').each((metadata, { primaryKey }) => {
      if (typeof primaryKey === 'string') found.push({ key: primaryKey, metadata });
    });
    return found;
  });
  return rows ?? [];
}

/** What is stored for a revision, with a note of anything missing. */
export interface StoredEnvelope {
  readonly envelope: unknown;
  readonly problems: readonly string[];
}

interface StoredRows {
  readonly metadata: unknown;
  readonly row: unknown;
  readonly regions: readonly SavedRegion[];
}

function readRows(
  key: string,
  name: string,
  tables: readonly string[],
): Promise<StoredRows | undefined> {
  return reading(name, tables, async (db) => ({
    metadata: await db.table<unknown, string>('revisions').get(key),
    row: await db.table<unknown, string>('payloads').get(key),
    regions: tables.includes('regions')
      ? await db.table<SavedRegion>('regions').where('token').equals(key).sortBy('index')
      : [],
  }));
}

export async function readStoredSave(
  key: string,
  name: string = SAVE_DATABASE,
): Promise<StoredEnvelope> {
  let stored = await readRows(key, name, ['revisions', 'payloads', 'regions']);
  // A database from before the binary format has no table of map regions.
  if (!stored) stored = await readRows(key, name, ['revisions', 'payloads']);
  return envelopeOf(stored);
}

function envelopeOf(stored: StoredRows | undefined): StoredEnvelope {
  if (!stored?.metadata)
    throw new Error('This save is no longer in the browser. Refresh the list.');
  const payload = isRecord(stored.row) ? stored.row['payload'] : undefined;
  if (!isRecord(stored.row) || !isRecord(payload))
    return { envelope: stored.metadata, problems: ['The saved world is missing.'] };
  const expected = stored.row['regions'];
  // Saves from before the binary format hold everything in the payload.
  if (typeof expected !== 'number') return { envelope: payload, problems: [] };
  const missing = expected - stored.regions.length;
  return {
    envelope: {
      ...payload,
      world: {
        ...(isRecord(payload['world']) ? payload['world'] : {}),
        regions: stored.regions.map(({ column, row, entities, bytes }) => ({
          column,
          row,
          entities,
          bytes,
        })),
      },
    },
    problems: missing > 0 ? [`${missing} of ${expected} saved map squares are missing.`] : [],
  };
}
