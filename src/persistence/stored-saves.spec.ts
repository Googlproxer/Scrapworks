import { Dexie } from 'dexie';
import { Simulation } from '@simulation/ecs-runtime';
import { objectSaveFixture } from '../../tests/support/object-save-fixture';
import { saveFixture } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { IndexedDbSaveRepository } from './indexeddb-save-repository';
import { decodeSave, saveMetadata } from './save-codec';
import { listStoredSaves, readStoredSave } from './stored-saves';

describe('Stored saves', () => {
  let name: string;
  let repository: IndexedDbSaveRepository;

  function world() {
    const simulation = new Simulation(worldFixture());
    try {
      return simulation.capture();
    } finally {
      simulation.dispose();
    }
  }

  beforeEach(() => {
    name = 'stored-saves-test-' + crypto.randomUUID();
    repository = new IndexedDbSaveRepository(name);
  });

  afterEach(async () => {
    repository.close();
    await Dexie.delete(name);
  });

  it('reads a save beside a running game without disturbing it', async () => {
    expect(await listStoredSaves(name)).toEqual([]);
    expect(await Dexie.exists(name)).toBe(false);
    const save = saveFixture(world());
    await repository.save(save, null);
    expect((await listStoredSaves(name)).map(({ key }) => key)).toEqual([save.token]);
    const { envelope, problems } = await readStoredSave(save.token, name);
    expect(problems).toEqual([]);
    expect(decodeSave(envelope)).toEqual(save);
    // The game's own connection still works, so the read neither upgraded nor blocked it.
    expect(await repository.load(save.token)).toEqual(save);
    await expect(readStoredSave('gone', name)).rejects.toThrow('no longer in the browser');
  });

  it('returns what is left of a damaged save, and older saves as they were stored', async () => {
    const save = saveFixture(world());
    await repository.save(save, null);
    const old = objectSaveFixture(world(), 'old-run', 'old-token');
    const metadata = saveMetadata(old);
    const db = new Dexie(name);
    await db.open();
    await db.table('regions').where('token').equals(save.token).delete();
    await db.table('revisions').add(metadata);
    await db.table('payloads').add({ token: old.token, payload: old });
    await db.table('revisions').add({ ...metadata, token: 'bare' });
    db.close();
    const damaged = await readStoredSave(save.token, name);
    expect(damaged.problems).toEqual([
      `${save.world.regions.length} of ${save.world.regions.length} saved map squares are missing.`,
    ]);
    expect(damaged.envelope).toMatchObject({ token: save.token, world: { regions: [] } });
    expect(await readStoredSave(old.token, name)).toEqual({ envelope: old, problems: [] });
    expect((await readStoredSave('bare', name)).problems).toEqual(['The saved world is missing.']);
  });
});
