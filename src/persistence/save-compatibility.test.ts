import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { saveFixture } from '../../tests/support/save-fixture.ts';
import { worldFixture } from '../../tests/support/world-fixture';
import { Simulation } from '../simulation/ecs-runtime';
import { LEGACY_OPENING, NEW_GAME_OPENING } from '../content/opening';
import { RAPIER_VERSION } from '../contracts/physics';
import type { SaveSnapshot } from '../contracts/save';
import { MemorySaveRepository } from './memory-save-repository';
import { SaveCoordinator, type SaveHost } from './save-coordinator';
import { createBackup } from './save-backup';
import { saveCompatibility, SaveIncompatibleError } from './save-compatibility';

const owned: { dispose(): void }[] = [];
afterEach(() => {
  for (const value of owned.splice(0)) value.dispose();
});

function stored(contentVersion = NEW_GAME_OPENING.content.version): SaveSnapshot {
  const simulation = new Simulation(worldFixture(), { contentVersion });
  owned.push(simulation);
  return saveFixture(simulation.capture(), 'old-run', 'old-token');
}

test('a current save on the shipped map works with this version', () => {
  const save = stored();
  const verdict = saveCompatibility(save, { mapKey: save.mapKey });
  assert.equal(verdict.state, 'ready');
  assert.equal(verdict.playable, true);
});

test('the map check waits for game data without blocking Load', () => {
  const verdict = saveCompatibility(stored());
  assert.equal(verdict.state, 'checking');
  assert.equal(verdict.playable, true);
});

test('a save on earlier rules still loads and says why the new progression is missing', () => {
  const save = stored(LEGACY_OPENING.content.version);
  const verdict = saveCompatibility(save, { mapKey: save.mapKey });
  assert.equal(verdict.state, 'earlier-rules');
  assert.equal(verdict.playable, true);
  assert.match(verdict.detail, /New Game to play the current progression/);
});

test('each unplayable case names its reason in player terms', () => {
  const save = stored();
  const cases: [Partial<SaveSnapshot>, string | undefined, RegExp][] = [
    [{ mapKey: 'older-map' }, undefined, /world map has changed/],
    [{ contentVersion: 'restoration-1' }, undefined, /before the 1 m construction grid/],
    [{ contentVersion: 'future-progression-9' }, undefined, /future-progression-9/],
    [{ physicsVersion: '0.1.0' }, undefined, new RegExp(`0\\.1\\.0.*${RAPIER_VERSION}`)],
    [{}, 'Invalid saved research work.', /Invalid saved research work/],
  ];
  for (const [patch, loadFailure, reason] of cases) {
    const verdict = saveCompatibility({ ...save, ...patch }, { mapKey: save.mapKey, loadFailure });
    assert.equal(verdict.state, 'new-game');
    assert.equal(verdict.playable, false);
    assert.match(verdict.detail, reason);
    assert.match(verdict.detail, /Export it to keep a copy, or start a New Game/);
  }
});

function harness(options: { mapKey?: string; replace?: SaveHost['replace'] } = {}) {
  const repository = new MemorySaveRepository();
  const host: SaveHost = {
    binding: () => null,
    hold: () => () => undefined,
    capture: async () => {
      throw new Error('No active game.');
    },
    validate: vi.fn(async () => undefined),
    replace: vi.fn(options.replace ?? (async () => undefined)),
    mapKey: () => options.mapKey,
  };
  const coordinator = new SaveCoordinator(
    repository,
    host,
    async () => true,
    () => crypto.randomUUID(),
    () => '2026-12-20T00:00:00.000Z',
  );
  owned.push(coordinator);
  return { repository, host, coordinator };
}

test('a save for a changed map is explained before any world is built, and still exports', async () => {
  const save = stored();
  const h = harness({ mapKey: 'shipped-map' });
  await h.repository.save(save, null);
  await h.coordinator.refresh();
  await h.coordinator.load(save.token);
  assert.equal(h.coordinator.status.phase, 'error');
  assert.match(h.coordinator.status.message, /needs a New Game: The world map has changed/);
  assert.equal(vi.mocked(h.host.replace).mock.calls.length, 0);
  assert.equal((await h.coordinator.backup(save.token))?.data.type, 'application/octet-stream');
  assert.equal(vi.mocked(h.host.validate).mock.calls.length, 0);
});

test('a save the simulation refuses is remembered, explained and kept exportable', async () => {
  const save = stored();
  const h = harness({
    mapKey: save.mapKey,
    replace: async () => {
      throw new SaveIncompatibleError(new Error('Invalid saved research work.'));
    },
  });
  await h.repository.save(save, null);
  await h.coordinator.refresh();
  await h.coordinator.load(save.token);
  assert.match(
    h.coordinator.status.message,
    /does not work with this version of Scrapworks \(Invalid saved research work\)\. Export it/,
  );
  assert.equal(h.coordinator.status.loadFailures[save.token], 'Invalid saved research work.');
  // A second attempt is refused up front rather than rebuilding the world again.
  await h.coordinator.load(save.token);
  assert.equal(vi.mocked(h.host.replace).mock.calls.length, 1);
  assert.match(h.coordinator.status.message, /could not load this save/);
  assert.equal((await h.coordinator.backup(save.token))?.data.type, 'application/octet-stream');
});

test('a backup from another version is explained instead of failing strict decoding', async () => {
  const save = stored();
  const h = harness({ mapKey: save.mapKey });
  const foreign = {
    ...save,
    contentVersion: 'future-progression-9',
    world: { ...save.world, contentVersion: 'future-progression-9' },
  };
  await h.coordinator.inspect((await createBackup(foreign)).data);
  assert.match(h.coordinator.status.message, /backup needs a New Game.*future-progression-9/);
  assert.equal(h.coordinator.status.inspected, null);
});
