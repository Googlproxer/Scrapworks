import assert from 'node:assert/strict';
import { test } from 'vitest';
import { factoryFixture } from '../../tests/support/factory-fixture';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { MACHINES } from '../content/factory';
import { canFabricate } from '../content/first-factory';
import { hasPowerTerminal } from '../content/machinery-spatial';
import { LEGACY_OPENING, REGIONAL_OPENING, REVISED_OPENING } from '../content/opening';
import { makeBuilding } from './construction';
import { quantity, transact } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { FactorySystem, newMachine } from './factory';
import { preparePlayerSave } from './player-save';

const { content, technologies, recipes } = REGIONAL_OPENING;
const DEFINITION = { ...worldFixture(), blockers: [], deposits: [] };

test('a depot takes items from belts on three sides, passes them on and holds them when paused', () => {
  const side = factoryFixture(DEFINITION, (context) => new FactorySystem(context));
  const depot = side.add('depot-storage', 8, 8);
  // One full storage behind, one on each side, and an empty one in front.
  const feeds = [
    side.add('item-storage', 9, 6),
    side.add('item-storage', 6, 9, { rotation: 1 }),
    side.add('item-storage', 12, 9, { rotation: 3 }),
  ];
  const items = ['iron-ore', 'copper-ore', 'coal'];
  feeds.forEach(({ machine }, at) =>
    assert(transact(machine!.input, [], [{ item: items[at], quantity: 100 }], content)),
  );
  const exit = side.add('item-storage', 9, 11);
  side.start();
  for (let tick = 0; tick < 20 * 20; tick++) side.step();
  const { connections } = side.resources.factory!.transport!;
  assert.deepEqual(
    connections
      .filter(({ to }) => to === depot.id)
      .map(({ input }) => input)
      .sort(),
    ['back', 'left', 'right'],
  );
  for (const item of items) {
    assert(quantity(depot.machine!.input, item) > 0, `${item} arrives`);
    assert(quantity(exit.machine!.input, item) > 0, `${item} leaves again`);
  }

  const paused = side.command(
    { type: 'factory-configure', target: depot.id, enabled: false, recipe: null },
    [],
  );
  assert(paused.accepted);
  const held = structuredClone(depot.machine!.input);
  for (let tick = 0; tick < 5 * 20; tick++) side.step();
  assert.deepEqual(depot.machine!.input, held);
  // The bag still works while belts are paused.
  const loaded = side.command(
    {
      type: 'factory-transfer',
      target: depot.id,
      buffer: 'input',
      direction: 'load',
      item: 'survey-kit',
      quantity: 5,
    },
    [{ item: 'survey-kit', quantity: 5 }],
  );
  assert(loaded.accepted);
  assert.equal(quantity(depot.machine!.input, 'survey-kit'), 5);
});

test('a depot holds 24 stacks, three times an item storage, and needs no power', () => {
  assert.equal(MACHINES['depot-storage'].inputSlots, 24);
  assert.equal(MACHINES['depot-storage'].inputSlots, 3 * MACHINES['item-storage'].inputSlots);
  assert.equal(MACHINES['depot-storage'].watts, 0);
  assert(!hasPowerTerminal('depot-storage'));
});

test('a full depot survives a save and load', () => {
  const definition = worldFixture();
  const initial = new Simulation(definition);
  const snapshot = initial.capture();
  initial.dispose();
  const id = 'building-1';
  const building = makeBuilding(definition, id, 'depot-storage', { column: 12, row: 12 }, 0);
  const machine = newMachine('depot-storage', id, null);
  assert(transact(machine.input, [], [{ item: 'iron-ore', quantity: 2400 }], content));
  assert(!transact(machine.input, [], [{ item: 'iron-ore', quantity: 1 }], content));
  for (const technology of technologies)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  snapshot.resources.nextEntityId = 100;
  snapshot.entities.push({
    id,
    kind: 'building',
    transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
    building,
    machine,
  });
  rebuildPhysics(snapshot);
  const loaded = preparePlayerSave(savedCopy(snapshot));
  const simulation = new Simulation(loaded.definition, { snapshot: loaded });
  try {
    const stored = simulation.capture().entities.find((entity) => entity.id === id)!.machine!;
    assert.equal(quantity(stored.input, 'iron-ore'), 2400);
  } finally {
    simulation.dispose();
  }
});

test('depot storage is tier 2 research, and the building itself needs only plates', () => {
  const technology = technologies.find(({ id }) => id === 'depot-storage')!;
  assert.deepEqual(technology.requires, [
    'sorting-logistics',
    'ore-smelting',
    'advanced-fabrication',
  ]);
  assert.deepEqual(technology.costs, [
    { item: 'research-kit', quantity: 10 },
    { item: 'survey-kit', quantity: 10 },
  ]);
  const assembly = recipes.find(({ id }) => id === 'assemble-depot-storage')!;
  assert.deepEqual(
    assembly.inputs.map(({ item }) => item),
    ['frame', 'mechanical-part'],
  );
  assert(assembly.handcraft && canFabricate(assembly, 'medium', ['depot-storage']));
  for (const older of [LEGACY_OPENING, REVISED_OPENING])
    assert(!older.content.technologies.includes('depot-storage'));
});
