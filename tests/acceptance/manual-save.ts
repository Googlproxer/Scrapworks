import type { Page } from 'playwright';
import type { SavedRegion, SaveMetadata, SavedWorld } from '../../src/contracts/save.ts';
import type { EntityData, SimulationSnapshot } from '../../src/contracts/simulation.ts';
import { unpackData } from '../../src/core/packed-data.ts';
import type { ObjectSave } from '../support/object-save-fixture.ts';

/** A stored revision with its world unpacked. The authored map is not part of a save. */
export type OpenedSave = SaveMetadata & {
  readonly world: Omit<SimulationSnapshot, 'definition' | 'physics'>;
};

/** Unpack one stored or exported save for inspection, without the game's validation. */
export function openSave(save: SaveMetadata & { readonly world: SavedWorld }): OpenedSave {
  const { world } = save;
  return {
    ...save,
    world: {
      version: world.version,
      contentVersion: world.contentVersion,
      resources: unpackData(world.resources) as SimulationSnapshot['resources'],
      entities: [
        unpackData(world.player) as EntityData,
        ...world.regions.flatMap((region) => unpackData(region.bytes) as EntityData[]),
      ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    },
  };
}

export async function readSavedHistory(page: Page): Promise<SaveMetadata[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('ScrapworksGameplaySaves');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      return await new Promise<SaveMetadata[]>((resolve, reject) => {
        const tx = db.transaction('revisions', 'readonly'),
          r = tx.objectStore('revisions').getAll();
        tx.oncomplete = () => resolve(r.result as SaveMetadata[]);
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

export async function readManualSave(page: Page, runId?: string): Promise<OpenedSave | undefined> {
  const revisions = (await readSavedHistory(page)).filter((m) => m.kind === 'manual');
  const selectedRun =
    runId ?? revisions.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0]?.runId;
  // Sequence is authoritative within a run, including when a resumed virtual clock moves back.
  const selected = revisions
    .filter((m) => m.runId === selectedRun)
    .sort((a, b) => b.sequence - a.sequence)[0];
  if (!selected) return undefined;
  const stored = await page.evaluate(async (token) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('ScrapworksGameplaySaves');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      return await new Promise<{ payload: unknown; regions: unknown[] }>((resolve, reject) => {
        const tx = db.transaction(['payloads', 'regions'], 'readonly'),
          payload = tx.objectStore('payloads').get(token),
          regions = tx.objectStore('regions').index('token').getAll(token);
        tx.oncomplete = () =>
          resolve({ payload: payload.result?.payload, regions: regions.result as unknown[] });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, selected.token);
  const payload = stored.payload as
    ObjectSave | (SaveMetadata & { readonly world: SavedWorld }) | undefined;
  if (!payload) return undefined;
  if (payload.schema === 2) return payload as ObjectSave;
  return openSave({
    ...payload,
    world: { ...(payload.world as SavedWorld), regions: stored.regions as SavedRegion[] },
  });
}

/** Isolated prepared-fixture insertion; never used by production or CI playthroughs. */
export async function seedSave(page: Page, save: unknown): Promise<void> {
  await page.evaluate(async (input) => {
    const payload = input as ObjectSave;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('ScrapworksGameplaySaves');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['revisions', 'payloads', 'runs'], 'readwrite');
        const { world: _world, ...metadata } = payload;
        tx.objectStore('revisions').put(metadata);
        tx.objectStore('payloads').put({ token: payload.token, payload });
        tx.objectStore('runs').put({
          runId: payload.runId,
          token: payload.token,
          sequence: payload.sequence,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, save);
}

export async function corruptNewestSave(page: Page): Promise<void> {
  const newest = (await readSavedHistory(page)).sort(
    (a, b) => b.savedAt.localeCompare(a.savedAt) || b.sequence - a.sequence,
  )[0];
  if (!newest) throw new Error('No fixture revision to corrupt.');
  await page.evaluate(async (token) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('ScrapworksGameplaySaves');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('payloads', 'readwrite'),
          store = tx.objectStore('payloads'),
          r = store.get(token);
        r.onsuccess = () =>
          store.put({ ...r.result, payload: { ...r.result.payload, schema: 999 } });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, newest.token);
}

/** A prior success message may remain visible while another save is queued. Observe its commit. */
export async function saveThroughUi(page: Page): Promise<OpenedSave> {
  const previous = new Set((await readSavedHistory(page)).map((revision) => revision.token));
  await page.getByRole('button', { name: 'Save progress', exact: true }).click();
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    const committed = (await readSavedHistory(page)).find(
      (revision) => revision.kind === 'manual' && !previous.has(revision.token),
    );
    if (committed) {
      const saved = await readManualSave(page, committed.runId);
      if (saved) return saved;
    }
    await page.waitForTimeout(50);
  }
  throw new Error(
    'Save did not commit a new IndexedDB token within 30 seconds: ' +
      (await page.locator('body').innerText()),
  );
}
