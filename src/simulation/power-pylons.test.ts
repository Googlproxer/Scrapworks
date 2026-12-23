import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { factoryFixture, type FactoryFixture } from '../../tests/support/factory-fixture';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { cableEnds, PYLON_SPAN_HEIGHT } from '../content/machinery-spatial';
import { NEW_GAME_OPENING } from '../content/opening';
import type { FactoryCommand } from '../contracts/factory';
import type { ItemStack } from '../contracts/simulation';
import type { WorldDefinition } from '../contracts/world';
import { makeBuilding } from './construction';
import { emptyInventory, quantity, transact } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { FactorySystem } from './factory';
import { validateFactoryPlacement } from './factory-placement';
import { preparePlayerSave } from './player-save';
import { validatePowerConnection } from './power-connection';

const WORLD: WorldDefinition = {
  ...worldFixture(),
  grid: { origin: { x: -10, z: -10 }, columns: 64, rows: 20, metresPerCell: 2 },
  terrain: Array<string>(64 * 20).fill('soil'),
  blockers: [],
  deposits: [],
};
const CABLE: ItemStack = { item: 'power-connection', quantity: 1 };
const PYLON: ItemStack = { item: 'power-pylon', quantity: 1 };

const factory = () => {
  const side = factoryFixture(WORLD, (context) => new FactorySystem(context));
  side.start();
  return side;
};

const place = (side: FactoryFixture, column: number, bag: readonly ItemStack[]) => {
  const cell = { column, row: 4 };
  const { position } = makeBuilding(WORLD, 'at', 'power-pylon', cell, 0);
  side.player.transform!.position = { ...position, z: position.z + 1.5 };
  const inventory = (side.player.inventory = emptyInventory());
  transact(inventory, [], bag, NEW_GAME_OPENING.content);
  const outcome = side.system.command({
    type: 'factory-place',
    equipment: 'power-pylon',
    cell,
    rotation: 0,
  });
  assert(outcome.accepted, `column ${column}: ${outcome.reason}`);
  return { id: side.entities.at(-1)!.id, inventory };
};

const wires = (side: FactoryFixture) =>
  side.resources.factory!.connections.map(({ from, to }) => [from, to]);

const connect = (from: string, to: string): FactoryCommand => ({
  type: 'factory-connect',
  from,
  to,
});

test('a line of pylons powers a machine far from the generator until a pylon is removed', () => {
  const side = factory();
  const turbine = side.add('wind-turbine', 2, 4);
  const line = [5, 45, 85].map((column) => place(side, column, [PYLON, CABLE]).id);
  assert.deepEqual(wires(side), [
    [line[0], line[1]],
    [line[1], line[2]],
  ]);
  const scrubber = side.add('air-scrubber', 88, 4);
  side.system.layoutChanged!();
  assert(side.command(connect(turbine.id, line[0]), [CABLE]).accepted);
  assert(side.command(connect(scrubber.id, line[2]), [CABLE]).accepted);
  side.step();
  const powered = side.state().summary;
  assert.equal(scrubber.machine!.allocated, 120);
  assert.deepEqual(
    powered.networks!.map(({ members }) => members),
    [[turbine.id, ...line, scrubber.id].sort()],
  );
  // Pylons neither work nor wait, so they never ask for attention.
  assert.deepEqual(powered.alerts, []);

  const removed = side.command({ type: 'factory-dismantle', target: line[1] }, []);
  assert(removed.accepted);
  assert.equal(quantity(removed.inventory, 'power-pylon'), 1);
  assert.equal(quantity(removed.inventory, 'power-connection'), 2);
  side.step();
  side.state();
  assert.equal(scrubber.machine!.allocated, 0);
  assert.equal(scrubber.machine!.status, 'no-power');
});

test('a new pylon joins only the nearest pylon in range, spending one carried cable', () => {
  const side = factory();
  const first = place(side, 5, [PYLON, CABLE]);
  assert.equal(quantity(first.inventory, 'power-connection'), 1, 'Nothing to join');
  const second = place(side, 25, [PYLON, CABLE]);
  assert.equal(quantity(second.inventory, 'power-connection'), 0);
  const third = place(side, 40, [PYLON, { ...CABLE, quantity: 5 }]);
  assert.equal(quantity(third.inventory, 'power-connection'), 4);
  assert.deepEqual(wires(side), [
    [first.id, second.id],
    [second.id, third.id],
  ]);
  place(side, 81, [PYLON, CABLE]);
  assert.equal(wires(side).length, 2, 'Forty-one metres is too far');

  const unwired = place(side, 100, [PYLON]);
  assert.equal(wires(side).length, 2, 'It still stands without a cable to spend');
  assert(side.command(connect(side.entities.at(-2)!.id, unwired.id), [CABLE]).accepted);
  assert.equal(wires(side).length, 3);
});

test('only a cable between two pylons reaches forty metres', () => {
  const at = (id: string, kind: 'power-pylon' | 'recycler', column: number) =>
    makeBuilding(WORLD, id, kind, { column, row: 4 }, 0);

  const near = at('near', 'power-pylon', 5);
  const view = {
    player: { position: near.position, facing: 0, moving: false, sprinting: false },
    buildings: [
      near,
      at('far', 'power-pylon', 45),
      at('beyond', 'power-pylon', 46),
      at('machine', 'recycler', 17),
      at('distant', 'recycler', 18),
    ],
    deposits: [],
  };

  const reason = (to: string) => validatePowerConnection(WORLD, view, 'near', to).reason;

  assert.equal(reason('far'), null);
  assert.equal(reason('beyond'), 'cable-too-long');
  assert.equal(reason('machine'), null);
  assert.equal(reason('distant'), 'cable-too-long');

  // Spans hang from the masts; a machine's cable stays at its own terminal height.
  const heights = (to: number) => cableEnds(near, view.buildings[to]).map(({ y }) => y);

  assert.deepEqual(heights(1), [PYLON_SPAN_HEIGHT, PYLON_SPAN_HEIGHT]);
  assert.deepEqual(heights(3), [1, 1]);

  const preview = (kind: 'power-pylon' | 'battery') =>
    validateFactoryPlacement(WORLD, view, kind, { column: 7, row: 4 }, 0).link;

  assert.equal(preview('power-pylon'), 'near');
  assert.equal(preview('battery'), undefined);
});

const owned: Simulation[] = [];
afterEach(() => {
  for (const simulation of owned.splice(0)) simulation.dispose();
});

const run = (...args: ConstructorParameters<typeof Simulation>) => {
  const simulation = new Simulation(...args);
  owned.push(simulation);
  return simulation;
};

const still = { x: 0, z: 0, sprint: false };

test('a save from before pylons still loads, researches them and keeps a long span', () => {
  const snapshot = run(WORLD).capture();
  const { research } = snapshot.resources;
  for (const technology of NEW_GAME_OPENING.technologies)
    if (technology.id !== 'power-pylons')
      research[technology.id] = {
        consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
        work: technology.seconds,
        unlocked: true,
      };
  const bag = snapshot.entities.find((entity) => entity.kind === 'player')!.inventory!;
  assert(
    transact(
      bag,
      [],
      [
        { ...PYLON, quantity: 2 },
        { ...CABLE, quantity: 2 },
        { item: 'research-kit', quantity: 10 },
      ],
      NEW_GAME_OPENING.content,
    ),
  );
  const saved = preparePlayerSave(savedCopy(snapshot));
  assert.equal(saved.resources.research['power-pylons'], undefined);
  const simulation = run(saved.definition, { snapshot: saved });

  const pylonAt = (column: number) =>
    simulation.step(still, [
      { type: 'factory-place', equipment: 'power-pylon', cell: { column, row: 11 }, rotation: 0 },
    ]).commandResults[0].reason;

  assert.equal(pylonAt(12), 'locked');

  research['power-pylons'] = {
    consumed: { 'research-kit': 10 },
    work: 100,
    unlocked: true,
  };
  const built = run(snapshot.definition, { snapshot }).capture();
  // The far end of the span is out of walking range for a unit test, so add both ends directly.
  const other = run(built.definition, { snapshot: built });
  const near = other.step(still, [
    { type: 'factory-place', equipment: 'power-pylon', cell: { column: 12, row: 11 }, rotation: 0 },
  ]).commandResults[0];
  assert.deepEqual(near, { accepted: true, reason: null });
  const line = other.capture();
  const pylon = line.entities.find(({ building }) => building?.buildingId === 'power-pylon')!;

  const reach = (metres: number) => {
    const extended = structuredClone(line);
    const building = makeBuilding(
      WORLD,
      'building-900',
      'power-pylon',
      { column: 12 + metres, row: 11 },
      0,
    );
    extended.entities.push({
      ...structuredClone(pylon),
      id: building.id,
      building,
      transform: { ...pylon.transform!, position: { ...building.position } },
    });
    extended.resources.nextEntityId = 1000;
    extended.resources.factory!.connections.push({
      id: 'connection-901',
      from: pylon.id,
      fromPort: 'power',
      to: building.id,
      toPort: 'power',
    });
    rebuildPhysics(extended);
    return savedCopy(extended);
  };

  const reloaded = preparePlayerSave(reach(40));
  assert.equal(
    run(reloaded.definition, { snapshot: reloaded }).view.factory!.connections.length,
    1,
  );
  assert.throws(() => preparePlayerSave(reach(41)), /exceeds reach/);
});
