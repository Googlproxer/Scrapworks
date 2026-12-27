import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { FACTORY_SETTINGS } from '../content/factory';
import { REGIONAL_OPENING } from '../content/opening';
import type { FactoryJob, MachineKind } from '../contracts/factory';
import type { SimulationSnapshot } from '../contracts/simulation';
import { makeBuilding } from './construction';
import { Simulation } from './ecs-runtime';
import { newMachine } from './factory';
import { preparePlayerSave } from './player-save';
import { loadPlayerSave } from './rebalanced-save';

const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

const start = (...args: ConstructorParameters<typeof Simulation>) => {
  const sim = new Simulation(...args);
  owned.push(sim);
  return sim;
};

/** Coal power is half researched, so what follows from it is not. */
const UNFINISHED = [
  'coal-power',
  'ore-smelting',
  'depot-storage',
  'deep-extraction',
  'electric-smelting',
  'heated-greenhouse',
  'ceramics',
  'horticulture',
  'glasshouse',
  'pollution-mitigation',
];

/** A factory in mid-job, saved while every number was different from today's. */
function olderBalance(): SimulationSnapshot {
  const definition = worldFixture();
  const save = start(definition).capture();
  for (const technology of REGIONAL_OPENING.technologies)
    if (!UNFINISHED.includes(technology.id))
      save.resources.research[technology.id] = {
        // Every price and duration was one higher.
        consumed: Object.fromEntries(technology.costs.map((c) => [c.item, c.quantity + 1])),
        work: technology.seconds + 1,
        unlocked: true,
      };
  save.resources.research['coal-power'] = {
    consumed: { 'research-kit': 5 },
    work: 107,
    unlocked: false,
  };
  save.resources.nextEntityId = 100;
  save.resources.factory = { connections: [] };

  const add = (
    kind: MachineKind,
    column: number,
    row: number,
    job: Pick<FactoryJob, 'recipe' | 'inputs' | 'outputs'>,
    recipe: string | null = null,
  ) => {
    const id = `building-${column}`;
    const building = makeBuilding(definition, id, kind, { column, row }, 0);
    const machine = newMachine(kind, id, null);
    machine.recipe = recipe;
    machine.requested = machine.allocated = 5000;
    machine.job = { ...job, remaining: 50, outputCommitted: false };
    machine.random = { ...machine.random, sequence: [0, 1, 2, 3, 4], cursor: 1 };
    save.entities.push({
      id,
      kind: 'building',
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      building,
      machine,
    });
  };

  add('recycler', 2, 2, {
    recipe: 'recycle-scrap',
    inputs: [{ item: 'scrap', quantity: 10 }],
    outputs: [{ item: 'plate', quantity: 5 }],
  });
  add(
    'basic-fabricator',
    8,
    2,
    {
      recipe: 'mechanical-part',
      inputs: [{ item: 'plate', quantity: 4 }],
      outputs: [{ item: 'mechanical-part', quantity: 2 }],
    },
    'mechanical-part',
  );
  const { opening } = save.entities.find((entity) => entity.opening)!;
  opening!.handcraft = {
    id: 'opening-job:40',
    recipe: 'mechanical-part',
    remaining: 20,
    inputs: [{ item: 'plate', quantity: 7 }],
    unitsLeft: 1,
  };
  opening!.handcraftVisible = true;
  Object.assign(opening!.minifab, {
    owned: true,
    status: 'making',
    request: { recipe: 'mechanical-part', left: 2 },
    job: { id: 'opening-job:41', recipe: 'mechanical-part', remaining: 30 },
    input: [{ item: 'plate', quantity: 6 }],
  });
  rebuildPhysics(save);
  return save;
}

test('a save from before a balance change is fitted to the new numbers and plays on', () => {
  const save = savedCopy(olderBalance());
  assert.throws(() => preparePlayerSave(save));
  const loaded = loadPlayerSave(save);

  const { research } = loaded.resources;
  assert.deepEqual(research['solar-power'], {
    unlocked: true,
    work: 15,
    consumed: { plate: 2, wire: 2, 'electrical-part': 1 },
  });
  // Five kits stay paid, and the work stays inside the sixth.
  assert.deepEqual(research['coal-power'], {
    unlocked: false,
    work: 60,
    consumed: { 'research-kit': 5 },
  });

  const machines = loaded.entities.flatMap(({ machine }) => (machine ? [machine] : []));
  assert.deepEqual(
    machines.map(({ job, requested }) => [requested, job!.remaining, job!.inputs[0].quantity]),
    [
      [120, FACTORY_SETTINGS.recyclerSeconds, FACTORY_SETTINGS.recyclerInput],
      [80, 4, 2],
    ],
  );

  const player = loaded.entities.find((entity) => entity.opening)!;
  assert.equal(player.opening!.handcraft, null);
  assert.equal(player.opening!.minifab.job, null);
  assert.equal(player.opening!.minifab.request?.left, 2);
  // Both jobs gave their plates back.
  assert.deepEqual(player.inventory!.slots[0], { item: 'plate', quantity: 13 });

  const resumed = start(loaded.definition, { snapshot: loaded });
  for (let tick = 0; tick < 40; tick++) resumed.step({ x: 0, z: 0, sprint: false });
  assert.doesNotThrow(() => preparePlayerSave(resumed.capture()));
});

test('saves that already fit are left alone, and damaged ones are still refused', () => {
  const fits = savedCopy(start(worldFixture()).capture());
  assert.deepEqual(loadPlayerSave(fits), preparePlayerSave(fits));
  const damaged = olderBalance();
  damaged.entities.find(({ id }) => id === 'building-2')!.machine!.status = 'melting' as never;
  let reason: unknown;
  try {
    preparePlayerSave(damaged);
  } catch (error) {
    reason = error;
  }
  assert.throws(
    () => loadPlayerSave(damaged),
    (error: Error) => error.message === (reason as Error).message,
  );
  assert.throws(() => loadPlayerSave(null));
});
