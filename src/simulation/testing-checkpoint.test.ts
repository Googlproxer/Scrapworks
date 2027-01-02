import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { LEGACY_OPENING, REVISED_OPENING } from '../content/opening';
import { validWorldCommand } from '../contracts/world-command';
import type { TestingCheckpointId } from '../contracts/testing-checkpoint';
import { worldFixture } from '../../tests/support/world-fixture';
import { Simulation, type SimulationOptions } from './simulation';
import { OpeningSystem, newOpening } from './opening';
import { emptyInventory, planTransaction } from './domain/inventory';
import { preparePlayerSave } from './player-save';

const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
const firstFactory = [
  'improvised-tools',
  'material-recovery',
  'mechanical-assembly',
  'electrical-assembly',
  'mini-fabrication',
  'electrical-engineering',
  'solar-power',
  'wind-power',
  'mixed-recycling',
  'basic-fabrication',
  'extraction',
  'basic-logistics',
];
const sortingLabs = [
  ...firstFactory,
  'medium-fabrication',
  'laboratory-research',
  'sorting-logistics',
];
const restoration = [
  ...sortingLabs,
  'storage',
  'water-treatment',
  'greenhouse',
  'coal-power',
  'pollution-mitigation',
];

afterEach(() => {
  for (const simulation of owned.splice(0)) simulation.dispose();
});

function start(options: SimulationOptions = {}): Simulation {
  const simulation = new Simulation(worldFixture(), {
    testingCheckpointsEnabled: true,
    ...options,
  });
  owned.push(simulation);
  return simulation;
}

function apply(simulation: Simulation, checkpoint: TestingCheckpointId) {
  return simulation.step(still, [{ type: 'apply-testing-checkpoint', checkpoint }])
    .commandResults[0];
}

test.for([
  { checkpoint: 'first-factory', expected: firstFactory },
  { checkpoint: 'sorting-labs', expected: sortingLabs },
  { checkpoint: 'restoration', expected: restoration },
] as const)(
  '$checkpoint unlocks its full preset and stocks all recipes together',
  ({ checkpoint, expected }) => {
    const simulation = start();
    assert.deepEqual(apply(simulation, checkpoint), { accepted: true, reason: null });
    const view = simulation.view;
    assert.deepEqual(new Set(view.research), new Set(expected));
    assert.deepEqual(view.productionTotals, {});
    assert.deepEqual(view.opening!.extracted, {});
    assert(view.opening!.bag.slots.filter(Boolean).length <= 7);

    const recipes = REVISED_OPENING.recipes.filter(
      (recipe) => recipe.handcraft && expected.includes(recipe.technology),
    );
    const supply = recipes.flatMap((recipe) => {
      const batches = [
        'assemble-conveyor',
        'assemble-pipe',
        'assemble-power-connection',
        'basic-research-kit',
      ].includes(recipe.id)
        ? 8
        : 1;
      return recipe.inputs.map(({ item, quantity }) => ({ item, quantity: quantity * batches }));
    });
    const remaining = planTransaction(
      { slots: [...view.opening!.bag.slots] },
      supply,
      [],
      REVISED_OPENING.content,
    );
    assert.deepEqual(
      remaining?.filter(Boolean),
      checkpoint === 'restoration'
        ? [
            { item: 'scrap', quantity: 50 },
            { item: 'coal', quantity: 20 },
          ]
        : [{ item: 'scrap', quantity: 50 }],
    );
  },
);

test('legacy conveyors and storage follow sorting and checkpoint saves load', () => {
  const simulation = start({ contentVersion: LEGACY_OPENING.content.version });
  assert(apply(simulation, 'first-factory').accepted);
  assert.deepEqual(
    new Set(simulation.view.research),
    new Set(firstFactory.filter((id) => id !== 'basic-logistics')),
  );
  assert(apply(simulation, 'sorting-labs').accepted);
  assert(simulation.view.research.includes('sorting-logistics'));
  assert.equal(simulation.view.inventory['mechanical-part'], 34);
  assert(apply(simulation, 'restoration').accepted);
  const reopened = start({ snapshot: preparePlayerSave(simulation.capture()) });
  assert.deepEqual(reopened.view.research, simulation.view.research);
  assert.deepEqual(reopened.view.opening!.bag, simulation.view.opening!.bag);
});

test('reapplying replaces a full bag and an earlier preset keeps later research', () => {
  const original = start();
  assert(apply(original, 'restoration').accepted);
  const snapshot = original.capture();
  const player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  player.inventory!.slots.fill({ item: 'coal-generator', quantity: 5 });
  const simulation = start({ snapshot });
  assert(apply(simulation, 'first-factory').accepted);
  assert.deepEqual(new Set(simulation.view.research), new Set(restoration));
  assert.equal(simulation.view.inventory['coal-generator'], undefined);
  assert.equal(simulation.view.inventory['coal'], undefined);
  const restocked = simulation.view.opening!.bag;
  const partiallySpent = simulation.capture();
  partiallySpent.entities.find((entity) => entity.kind === 'player')!.inventory!.slots.fill(null);
  const restarted = start({ snapshot: partiallySpent });
  assert(apply(restarted, 'first-factory').accepted);
  assert.deepEqual(restarted.view.opening!.bag, restocked);
});

test('checkpoints remove completed queue entries and preserve other research, equipment, work and history', () => {
  const initial = start();
  assert(apply(initial, 'sorting-labs').accepted);
  const snapshot = initial.capture();
  snapshot.resources.productionTotals = { 'research-kit': 8, prybar: 1 };
  snapshot.resources.extractionTotals = { scrap: 10 };
  snapshot.resources.research['storage'] = {
    consumed: { 'research-kit': 1 },
    work: 13,
    unlocked: false,
  };
  const player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  player.equipment!.tool = 'prybar';
  player.opening!.fieldEnabled = false;
  player.opening!.researchQueue = ['water-treatment', 'storage', 'greenhouse'];
  const simulation = start({ snapshot: preparePlayerSave(snapshot) });
  const commands = simulation.step(still, [
    { type: 'handcraft-ui', visible: true },
    { type: 'craft', recipe: 'scrap-prybar', quantity: 1 },
    { type: 'handcraft-ui', visible: true, suspended: true },
  ]);
  assert(commands.commandResults.every((result) => result.accepted));
  const job = simulation.view.opening!.state.handcraft;
  assert(job);
  assert(apply(simulation, 'first-factory').accepted);
  assert.deepEqual(
    simulation.view.opening!.ledgers['storage'],
    snapshot.resources.research['storage'],
  );
  assert.deepEqual(simulation.view.opening!.state.researchQueue, player.opening!.researchQueue);
  assert(apply(simulation, 'restoration').accepted);
  const view = simulation.view;
  assert.deepEqual(view.opening!.state.researchQueue, []);
  assert.deepEqual(view.opening!.state.handcraft, job);
  assert.equal(view.opening!.tool, 'prybar');
  assert.deepEqual(view.productionTotals, snapshot.resources.productionTotals);
  assert.deepEqual(view.opening!.extracted, snapshot.resources.extractionTotals);
  assert.deepEqual(
    preparePlayerSave(simulation.capture()).resources.research,
    view.opening!.ledgers,
  );
});

test('a capacity failure or disabled tool leaves research and bag intact', () => {
  const simulation = start({ testingCheckpointsEnabled: false, developerFixture: true });
  assert.deepEqual(apply(simulation, 'restoration'), { accepted: false, reason: 'unavailable' });
  assert.deepEqual(simulation.view.research, []);
  assert.deepEqual(simulation.view.inventory, {});
  assert.equal(
    validWorldCommand({ type: 'apply-testing-checkpoint', checkpoint: 'unknown' }),
    false,
  );

  const inventory = emptyInventory(1);
  inventory.slots[0] = { item: 'scrap', quantity: 15 };
  const resources = { research: {}, productionTotals: {}, extractionTotals: {} };
  const player = {
    id: 'player',
    kind: 'player' as const,
    inventory,
    opening: newOpening(),
    equipment: { tool: null },
    slot: 0,
    generation: 1,
    dirty: 0,
  };
  const opening = new OpeningSystem({
    definition: worldFixture(),
    catalogue: REVISED_OPENING,
    player,
    resources,
    piles: [],
    get: () => undefined,
    allocateId: () => '',
    mark: vi.fn(),
    add: vi.fn(),
    remove: vi.fn(),
  });
  const before = structuredClone(opening.view());
  assert.deepEqual(opening.applyTestingCheckpoint('first-factory'), {
    accepted: false,
    reason: 'capacity',
  });
  assert.deepEqual(opening.view(), before);
});
