import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { worldFixture } from '../../tests/support/world-fixture';
import type { SaveMetadata } from '../contracts/save';
import { packWorld } from '../core/saved-world';
import { Simulation } from '../simulation/ecs-runtime';
import { MemorySaveRepository } from './memory-save-repository';
import { saveCompatibility } from './save-compatibility';
import { SaveCoordinator, type SaveOutcome } from './save-coordinator';

const owned: { dispose(): void }[] = [];
afterEach(() => {
  for (const value of owned.splice(0)) value.dispose();
});

function harness() {
  const simulation = new Simulation(worldFixture());
  const repository = new MemorySaveRepository();
  const check: { fault?: string } = {};
  let serial = 0;
  let version = 1;

  const binding = () => ({ runId: 'run', generation: 1, version, pending: false });

  const coordinator = new SaveCoordinator(
    repository,
    {
      binding,
      hold: () => () => undefined,
      capture: async () => ({
        boundary: binding(),
        packed: Promise.resolve({ world: packWorld(simulation.capture()), ...check }),
      }),
      validate: async () => undefined,
      replace: async () => undefined,
    },
    async () => true,
    () => `token-${++serial}`,
    () => '2026-12-27T00:00:00.000Z',
  );
  owned.push(coordinator, simulation);
  const outcomes: SaveOutcome[] = [];
  coordinator.outcomes$.subscribe((outcome) => outcomes.push(outcome));

  const save = () => {
    version++;
    return coordinator.save();
  };

  return { coordinator, repository, check, outcomes, save };
}

const faults = (revisions: readonly SaveMetadata[]) => revisions.map(({ fault }) => fault);

test('saves that would not load never push out the ones that do', async () => {
  const { coordinator, repository, check, outcomes, save } = harness();
  for (let count = 0; count < 3; count++) assert(await save());
  const good = (await repository.list()).map(({ token }) => token);

  check.fault = 'Unowned MiniFab work';
  for (let count = 0; count < 4; count++) assert.equal(await save(), null);
  const kept = await repository.list();
  assert.deepEqual(
    kept.slice(1).map(({ token }) => token),
    good,
  );
  assert.deepEqual(faults(kept), ['Unowned MiniFab work', undefined, undefined, undefined]);
  assert.equal(coordinator.status.phase, 'error');
  assert.match(coordinator.status.message, /may not load.*Unowned MiniFab work.*Earlier saves/);
  assert(coordinator.dirty, 'Progress that may not load is not safely saved');
  assert(outcomes.every((outcome) => outcome.kind === 'failed' && outcome.phase === 'saving'));

  delete check.fault;
  assert(await save());
  assert.equal(coordinator.status.message, 'Game saved.');
  assert.equal(coordinator.dirty, false);
  assert.deepEqual(faults((await repository.load())! && (await repository.list())), [
    undefined,
    'Unowned MiniFab work',
    undefined,
    undefined,
  ]);
});

test('a save that failed its check can still be tried, and says so before it is', async () => {
  const { repository, check, save } = harness();
  check.fault = 'Unowned MiniFab work.';
  await save();
  const [revision] = await repository.list();
  const verdict = saveCompatibility(revision, { mapKey: revision.mapKey });
  assert.equal(verdict.state, 'faulty');
  assert.equal(verdict.playable, true);
  assert.match(verdict.detail, /Unowned MiniFab work\. .*earlier save/);
});
