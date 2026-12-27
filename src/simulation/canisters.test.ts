import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { CANNING_SETTINGS, CANISTER, WATER_CANISTER } from '../content/canisters';
import { GREENHOUSES } from '../content/environment';
import { LEGACY_OPENING, REGIONAL_OPENING, REVISED_OPENING } from '../content/opening';
import type { MachineData, MachineKind } from '../contracts/factory';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldCommand } from '../contracts/world';
import { makeBuilding } from './construction';
import { emptyInventory, quantity } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { newMachine } from './factory';
import { preparePlayerSave } from './player-save';
import { loadPlayerSave } from './rebalanced-save';
import { waterVolume } from './water';

const { litres, seconds } = CANNING_SETTINGS;
const NEAR_LAKE = 'near-lake';
const OUTPOST = 'outpost';
const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

const DEFINITION = {
  ...worldFixture(),
  terrain: worldFixture().terrain.map((kind, cell) => (cell >= 90 ? 'water' : kind)),
  deposits: [],
  blockers: [],
};

function start(snapshot: SimulationSnapshot): Simulation {
  rebuildPhysics(snapshot);
  const saved = preparePlayerSave(savedCopy(snapshot));
  const sim = new Simulation(saved.definition, { snapshot: saved });
  owned.push(sim);
  return sim;
}

const machineIn = (snapshot: SimulationSnapshot, id: string): MachineData =>
  snapshot.entities.find((entity) => entity.id === id)!.machine!;

const bagIn = (snapshot: SimulationSnapshot) =>
  snapshot.entities.find(({ kind }) => kind === 'player')!.inventory!;

/** Hand a building water from the lake, as a pump would have. */
function supply(snapshot: SimulationSnapshot, id: string, volume: number, quality = 100): void {
  const [lake] = snapshot.resources.environment!.sources;
  machineIn(snapshot, id).utility!.water = [{ source: lake.id, volume, quality }];
  lake.extracted += volume;
  lake.volume -= volume;
}

/**
 * Two canning stations in reach of the player, on three turbines. The second one touches a
 * greenhouse, which has no other water.
 */
function outpost(canisters: number, water: number): SimulationSnapshot {
  const blank = new Simulation(DEFINITION);
  const snapshot = blank.capture();
  blank.dispose();
  for (const technology of REGIONAL_OPENING.technologies)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  snapshot.resources.nextEntityId = 100;

  const add = (id: string, kind: MachineKind, column: number, row: number) => {
    const building = makeBuilding(DEFINITION, id, kind, { column, row }, 0);
    snapshot.entities.push({
      id,
      kind: 'building',
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      building,
      machine: newMachine(kind, id, null),
    });
  };

  add('turbine-1', 'wind-turbine', 8, 6);
  add('turbine-2', 'wind-turbine', 5, 6);
  add('turbine-3', 'wind-turbine', 5, 9);
  add(NEAR_LAKE, 'canning-station', 8, 10);
  add(OUTPOST, 'canning-station', 12, 8);
  add('greenhouse', 'greenhouse', 14, 7);
  snapshot.resources.factory!.connections = [
    'turbine-2',
    'turbine-3',
    NEAR_LAKE,
    OUTPOST,
    'greenhouse',
  ].map((to) => ({
    id: `cable-${to}`,
    from: 'turbine-1',
    fromPort: 'power',
    to,
    toPort: 'power',
  }));
  for (let slot = 0; slot < canisters; slot++)
    bagIn(snapshot).slots[slot] = { item: CANISTER, quantity: 1 };
  if (water) supply(snapshot, NEAR_LAKE, water);
  // Its one pipe joint is a shared edge between the station and the greenhouse.
  snapshot.resources.environment!.connections = [
    { id: 'joint', from: OUTPOST, output: 'right', to: 'greenhouse', input: 'left' },
  ];
  snapshot.resources.environment!.automaticConnections = true;
  return snapshot;
}

/** Join a water tank to the station by the lake. */
function addTank(snapshot: SimulationSnapshot): string {
  const id = 'tank';
  const building = makeBuilding(DEFINITION, id, 'water-tank', { column: 8, row: 12 }, 0);
  snapshot.entities.push({
    id,
    kind: 'building',
    transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
    building,
    machine: newMachine('water-tank', id, null),
  });
  snapshot.resources.environment!.connections.push({
    id: 'tank-joint',
    from: NEAR_LAKE,
    output: 'front',
    to: id,
    input: 'back',
    bidirectional: true,
  });
  return id;
}

const run = (sim: Simulation, time: number) => {
  for (let tick = 0; tick < time * 20; tick++) sim.step(still);
};

function order(sim: Simulation, command: WorldCommand) {
  return sim.step(still, [command]).commandResults[0];
}

function load(sim: Simulation, target: string, item: string, count = 1): void {
  for (let n = 0; n < count; n++)
    assert.deepEqual(
      order(sim, {
        type: 'factory-transfer',
        target,
        buffer: 'input',
        direction: 'load',
        item,
        quantity: 1,
      }),
      { accepted: true, reason: null },
    );
}

const machine = (sim: Simulation, id: string) => machineIn(sim.capture(), id);

const bag = (sim: Simulation, item: string) => quantity(bagIn(sim.capture()), item);

/** Saving checks every litre against the lake it came from, and every filled canister. */
function reload(sim: Simulation): Simulation {
  const saved = preparePlayerSave(savedCopy(sim.capture()));
  const next = new Simulation(saved.definition, { snapshot: saved });
  owned.push(next);
  assert.deepEqual(next.capture(), sim.capture());
  return next;
}

test('canisters carry water to an outpost and come back empty to be used again', () => {
  let sim = start(outpost(3, 200));
  load(sim, NEAR_LAKE, CANISTER, 3);
  run(sim, seconds * 0.5);
  assert.equal(machine(sim, NEAR_LAKE).status, 'working');
  sim = reload(sim);
  run(sim, seconds * 2);
  const near = machine(sim, NEAR_LAKE);
  assert.equal(quantity(near.output, WATER_CANISTER), 2);
  assert.equal(quantity(near.input, CANISTER), 1);
  // The tank held enough for two. Now it is dry, and the third needs the player to see to it.
  assert.equal(near.status, 'missing-input');
  assert.equal(waterVolume(near.utility!.water), 0);
  assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
  assert.equal(bag(sim, WATER_CANISTER), 2);
  sim = reload(sim);

  const used = () => sim.capture().resources.environment!.sources[0].consumed;

  assert.equal(used(), 0);
  load(sim, OUTPOST, WATER_CANISTER, 2);
  run(sim, seconds * 0.5);
  sim = reload(sim);
  run(sim, seconds * 2);
  const { output, utility } = machine(sim, OUTPOST);
  assert.equal(quantity(output, CANISTER), 2);
  assert.equal(waterVolume(sim.capture().resources.environment!.canned!), 0);
  assert(waterVolume(utility!.water) > litres);
  assert(used() > 0);
  // The greenhouse drinks at its usual rate, and every litre is either used or still on its way.
  const before = used();
  run(sim, 60);
  assert(Math.abs(used() - before - 60 * GREENHOUSES.greenhouse.water) < 0.1);
  const waiting = [OUTPOST, 'greenhouse'].map((id) => waterVolume(machine(sim, id).utility!.water));
  assert(Math.abs(used() + waiting[0] + waiting[1] - 2 * litres) < 0.01);
  assert(order(sim, { type: 'factory-collect-output', target: OUTPOST }).accepted);
  assert.equal(bag(sim, CANISTER), 2);
  reload(sim);
});

test('a station waits for room before it empties a canister, without raising an alert', () => {
  const sim = start(outpost(4, 200));
  load(sim, NEAR_LAKE, CANISTER, 2);
  run(sim, seconds * 2 + 1);
  assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
  // Emptying them again fills the tank to the brim, and nothing drains it.
  load(sim, NEAR_LAKE, WATER_CANISTER, 2);
  run(sim, seconds * 2 + 1);
  assert.equal(waterVolume(machine(sim, NEAR_LAKE).utility!.water), 2 * litres);
  // A part-filled tank is only waiting too.
  load(sim, NEAR_LAKE, CANISTER, 1);
  run(sim, seconds + 1);
  assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
  assert.equal(waterVolume(machine(sim, NEAR_LAKE).utility!.water), litres);
  assert.deepEqual(
    sim.view.factory!.alerts!.filter(({ id }) => id === NEAR_LAKE),
    [],
  );
});

test('untreated water never enters a canister', () => {
  const snapshot = outpost(1, 0);
  const id = addTank(snapshot);
  supply(snapshot, id, 200, 40);
  const dirty = start(structuredClone(snapshot));
  load(dirty, NEAR_LAKE, CANISTER);
  run(dirty, seconds + 5);
  assert.equal(waterVolume(machine(dirty, NEAR_LAKE).utility!.water), 0);
  assert.equal(machine(dirty, NEAR_LAKE).status, 'missing-input');

  // The same tank of clean water shares itself with the station, which can then fill one.
  machineIn(snapshot, id).utility!.water[0].quality = 100;
  const clean = start(snapshot);
  load(clean, NEAR_LAKE, CANISTER);
  run(clean, 60);
  assert.equal(quantity(machine(clean, NEAR_LAKE).output, WATER_CANISTER), 1);
});

test('removing a station gives back its canisters, and full ones keep their water', () => {
  for (const emptying of [false, true]) {
    const sim = start(outpost(2, 200));
    load(sim, NEAR_LAKE, CANISTER, 2);
    run(sim, seconds * 2 + 1);
    assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
    if (emptying) {
      load(sim, OUTPOST, WATER_CANISTER, 2);
      run(sim, seconds / 2);
      assert(order(sim, { type: 'factory-dismantle', target: OUTPOST, confirmed: true }).accepted);
    } else assert(order(sim, { type: 'factory-dismantle', target: NEAR_LAKE }).accepted);
    assert.equal(bag(sim, WATER_CANISTER), 2);
    assert.equal(bag(sim, 'canning-station'), 1);
    assert.equal(waterVolume(sim.capture().resources.environment!.canned!), 2 * litres);
    reload(sim);
  }

  // Half-way through filling, the canister is still empty and its water goes back to the lake.
  const sim = start(outpost(1, 200));
  load(sim, NEAR_LAKE, CANISTER);
  run(sim, seconds / 2);
  assert(order(sim, { type: 'factory-dismantle', target: NEAR_LAKE, confirmed: true }).accepted);
  assert.equal(bag(sim, CANISTER), 1);
  const [lake] = reload(sim).capture().resources.environment!.sources;
  assert.equal(lake.returned, 200);
});

test('removing a building beside a working station leaves the water for its canister', () => {
  const snapshot = outpost(1, 200);
  const tank = addTank(snapshot);
  let sim = start(snapshot);
  load(sim, NEAR_LAKE, CANISTER);
  run(sim, seconds / 2);
  assert(order(sim, { type: 'factory-dismantle', target: tank, confirmed: true }).accepted);
  const { job, utility } = machine(sim, NEAR_LAKE);
  assert(job);
  assert(Math.abs(waterVolume(utility!.clean) - litres) < 1e-6);
  // Only the water that was still loose in the pipes drains back to the lake.
  assert.equal(waterVolume(utility!.water), 0);
  sim = reload(sim);
  run(sim, seconds);
  assert.equal(quantity(machine(sim, NEAR_LAKE).output, WATER_CANISTER), 1);
  reload(sim);
});

test('a save whose filled canisters do not match their water is refused', () => {
  const sim = start(outpost(2, 200));
  load(sim, NEAR_LAKE, CANISTER, 2);
  run(sim, seconds * 2 + 1);
  assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
  const saved = sim.capture();
  const slots = bagIn(saved).slots;
  const full = slots.findIndex((slot) => slot?.item === WATER_CANISTER);

  const extra = structuredClone(saved);
  bagIn(extra).slots[slots.indexOf(null)] = { item: WATER_CANISTER, quantity: 1 };
  assert.throws(() => preparePlayerSave(extra), /Filled canisters/);
  const lost = structuredClone(saved);
  bagIn(lost).slots[full] = null;
  assert.throws(() => preparePlayerSave(lost), /Filled canisters/);

  // It counts them wherever they are, such as in a buggy's hold.
  const loaded = structuredClone(saved);
  const cargo = emptyInventory(8);
  cargo.slots[0] = bagIn(loaded).slots[full];
  bagIn(loaded).slots[full] = null;
  loaded.entities.push({
    id: 'vehicle-1',
    kind: 'vehicle',
    transform: {
      position: { x: 6, y: 1, z: -7 },
      facing: 0,
      moving: false,
      sprinting: false,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
    vehicle: { model: 'scrap-buggy', cargo, driven: false },
  });
  rebuildPhysics(loaded);
  assert.equal(waterVolume(preparePlayerSave(loaded).resources.environment!.canned!), 200);
});

test('a job longer than the current balance allows is shortened when its save loads', () => {
  const sim = start(outpost(1, 200));
  load(sim, NEAR_LAKE, CANISTER);
  run(sim, 1);
  const saved = sim.capture();
  machineIn(saved, NEAR_LAKE).job!.remaining = seconds * 2;
  assert.throws(() => preparePlayerSave(saved), /canning job/);
  assert.equal(machineIn(loadPlayerSave(saved), NEAR_LAKE).job!.remaining, seconds);
});

test('a filled canister cannot be broken down for scrap', () => {
  const sim = start(outpost(2, 100));
  load(sim, NEAR_LAKE, CANISTER);
  run(sim, seconds + 1);
  assert(order(sim, { type: 'factory-collect-output', target: NEAR_LAKE }).accepted);
  assert.deepEqual(order(sim, { type: 'dismantle', item: WATER_CANISTER }), {
    accepted: false,
    reason: 'invalid-request',
  });
  assert(order(sim, { type: 'dismantle', item: CANISTER }).accepted);
});

test('canisters follow water treatment, need only scrap, and cost as much as a greenhouse', () => {
  const { technologies, recipes, content } = REGIONAL_OPENING;
  const technology = technologies.find(({ id }) => id === 'canning')!;
  assert.deepEqual(technology.requires, ['water-treatment']);
  assert.deepEqual(technology.costs, [{ item: 'research-kit', quantity: 15 }]);
  for (const id of [CANISTER, 'assemble-canning-station']) {
    const recipe = recipes.find((entry) => entry.id === id)!;
    assert.equal(recipe.technology, 'canning');
    assert(recipe.handcraft && recipe.minifab);
    for (const { item } of recipe.inputs)
      assert(['plate', 'mechanical-part', 'electrical-part'].includes(item));
  }
  assert.equal(content.items[CANISTER].solidValue, content.items['greenhouse'].solidValue);
  // Emptying and filling neither makes nor loses material.
  assert.equal(content.items[WATER_CANISTER].solidValue, content.items[CANISTER].solidValue);
  assert.equal(content.items[WATER_CANISTER].stackLimit, 1);
  for (const older of [LEGACY_OPENING, REVISED_OPENING])
    assert(!older.content.technologies.includes('canning'));
});
