import assert from 'node:assert/strict';
import { test } from 'vitest';
import { factoryFixture, type FactoryFixture } from '../../tests/support/factory-fixture';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { extractionTime, MACHINES } from '../content/factory';
import { canFabricate } from '../content/first-factory';
import { LEGACY_OPENING, REGIONAL_OPENING, REVISED_OPENING } from '../content/opening';
import type { MachineKind } from '../contracts/factory';
import type { QuarterTurn } from '../contracts/world';
import { checkConstructionSite } from './factory-placement';
import { ConstructionIndex, makeBuilding } from './construction';
import { quantity } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { FactorySystem, newMachine } from './factory';
import { preparePlayerSave } from './player-save';
import { loadPlayerSave } from './rebalanced-save';

const DEFINITION = { ...worldFixture(), blockers: [], deposits: [] };
const SCRAP = 0;
const COAL = 1;
const LITHIUM = 3;

/** An extractor at one spot on two turbines, which always make enough for it. */
function site(kind: MachineKind, deposit: number) {
  const side = factoryFixture(DEFINITION, (context) => new FactorySystem(context));
  side.deposits[deposit].deposit!.quantity = 10_000;
  const extractor = side.add(kind, 8, 8, { site: deposit });
  for (const column of [1, 4]) {
    const turbine = side.add('wind-turbine', column, 16);
    side.resources.factory!.connections.push({
      id: `cable:${column}`,
      from: turbine.id,
      fromPort: 'power',
      to: extractor.id,
      toPort: 'power',
    });
  }
  return { side, extractor };
}

const run = (side: FactoryFixture, seconds: number) => {
  for (let tick = 0; tick < seconds * 20; tick++) side.step();
};

/** Items a minute that reach the storage on each given side of an extractor. */
function delivered(kind: MachineKind, deposit: number, sides: readonly ('front' | 'back')[]) {
  const { side, extractor } = site(kind, deposit);
  const places = {
    front: [9, 11, 0],
    back: [9, 7, 2],
  } as const satisfies Record<string, readonly [number, number, QuarterTurn]>;
  const stores = sides.map((name) => {
    const [column, row, rotation] = places[name];
    return side.add('item-storage', column, row, { rotation });
  });
  side.start();
  run(side, 30);

  const stock = () =>
    stores.map(({ machine }) =>
      machine!.input.slots.reduce((total, slot) => total + (slot?.quantity ?? 0), 0),
    );

  const before = stock();
  run(side, 60);
  assert.equal(extractor.machine!.deposit, side.deposits[deposit].id);
  return stock().map((amount, at) => amount - before[at]);
}

test('a deep extractor digs every resource twice as fast as the first extractor', () => {
  for (const item of ['scrap', 'coal', 'iron-ore', 'tourmaline'])
    assert.equal(extractionTime('deep-extractor', item), extractionTime('extractor', item) / 2);
  for (const deposit of [SCRAP, COAL]) {
    const dug = (['extractor', 'deep-extractor'] as const).map((kind) => {
      const { side, extractor } = site(kind, deposit);
      side.start();
      let taken = 0;
      for (let second = 0; second < 60; second++) {
        run(side, 1);
        for (const slot of extractor.machine!.output.slots) taken += slot?.quantity ?? 0;
        extractor.machine!.output.slots = extractor.machine!.output.slots.map(() => null);
      }
      assert.equal(10_000 - side.deposits[deposit].deposit!.quantity, taken);
      return taken;
    });
    assert.deepEqual(dug, [120, 240]);
  }
});

test('its second output lets a deep extractor pass the limit of one belt', () => {
  // One connection carries 120 a minute, which the first extractor already fills.
  assert.deepEqual(delivered('extractor', COAL, ['front']), [120]);
  assert.deepEqual(delivered('deep-extractor', COAL, ['front']), [120]);
  assert.deepEqual(delivered('deep-extractor', COAL, ['front', 'back']), [120, 120]);
  assert.deepEqual(delivered('extractor', COAL, ['front', 'back']), [120, 0]);
});

test('a deep extractor needs a deposit of its own, like the first extractor', () => {
  const world = worldFixture();
  const index = new ConstructionIndex(world);

  const at = (column: number) =>
    makeBuilding(world, 'deep', 'deep-extractor', { column, row: 10 }, 0);

  assert.equal(checkConstructionSite(index, at(6), () => true).deposit, 'scrap');
  assert.equal(checkConstructionSite(index, at(12), () => true).reason, 'deposit-required');
});

test('damaged land slows a deep extractor in the same proportion', () => {
  const { side, extractor } = site('deep-extractor', LITHIUM);
  side.start();
  run(side, 1);
  assert.deepEqual(side.system.summary().alerts, [
    { id: extractor.id, buildingId: 'deep-extractor', status: 'restricted' },
  ]);
  assert(extractor.machine!.job!.flow! < 1);
  assert(extractor.machine!.job!.remaining <= extractionTime('deep-extractor', 'lithium-salt'));
});

/** A saved game with one deep extractor in mid-job. */
function save(remaining: number) {
  const definition = worldFixture();
  const initial = new Simulation(definition);
  const snapshot = initial.capture();
  initial.dispose();
  const id = 'building-1';
  const building = makeBuilding(definition, id, 'deep-extractor', { column: 6, row: 10 }, 0);
  const deposit = snapshot.entities.find((entity) => entity.deposit)!;
  const machine = newMachine('deep-extractor', id, deposit.id);
  machine.job = {
    recipe: 'extract-scrap',
    remaining,
    inputs: [],
    outputs: [{ item: 'scrap', quantity: 4 }],
    outputCommitted: false,
  };
  for (const technology of REGIONAL_OPENING.technologies)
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
  return savedCopy(snapshot);
}

test('a saved deep extractor loads, and one from a slower balance is fitted', () => {
  const longest = extractionTime('deep-extractor', 'scrap');

  const remaining = (loaded: ReturnType<typeof save>) =>
    loaded.entities.find(({ building }) => building)!.machine!.job!.remaining;

  assert.equal(remaining(preparePlayerSave(save(longest))), longest);
  assert.throws(() => preparePlayerSave(save(longest * 1.5)), /extraction job/);
  assert.equal(remaining(loadPlayerSave(save(longest * 1.5))), longest);
});

test('deep extraction is tier 2 research, and the machine needs copper from the outskirts', () => {
  const { technologies, recipes, blueprints } = REGIONAL_OPENING;
  const technology = technologies.find(({ id }) => id === 'deep-extraction')!;
  assert.deepEqual(technology.requires, ['ore-smelting', 'advanced-fabrication']);
  assert.deepEqual(technology.costs, [
    { item: 'research-kit', quantity: 20 },
    { item: 'survey-kit', quantity: 20 },
  ]);
  const assembly = recipes.find(({ id }) => id === 'assemble-deep-extractor')!;
  assert.equal(assembly.technology, 'deep-extraction');
  assert(assembly.inputs.some(({ item }) => item === 'circuit-board'));
  assert(canFabricate(assembly, 'advanced', ['deep-extraction']));
  assert(blueprints.some(({ id }) => id === 'deep-extractor'));
  // Twice the ore costs more than twice the power, so the first extractor keeps a use.
  assert(MACHINES['deep-extractor'].watts > 2 * MACHINES.extractor.watts);
  for (const older of [LEGACY_OPENING, REVISED_OPENING])
    assert(!older.content.technologies.includes('deep-extraction'));
});

test('removing a deep extractor gives it back whole and leaves uncommitted ore in the ground', () => {
  const { side, extractor } = site('deep-extractor', COAL);
  side.start();
  run(side, 0.5);
  const before = side.deposits[COAL].deposit!.quantity;
  const removed = side.command(
    { type: 'factory-dismantle', target: extractor.id, confirmed: true },
    [],
  );
  assert(removed.accepted);
  assert.equal(quantity(removed.inventory, 'deep-extractor'), 1);
  assert.equal(quantity(removed.inventory, 'coal'), 0);
  assert.equal(side.deposits[COAL].deposit!.quantity, before);
});
