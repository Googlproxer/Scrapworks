import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { savedCopy } from '../../tests/support/save-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { UTILITIES } from '../content/environment';
import { machineRunsRecipe } from '../content/first-factory';
import {
  LEGACY_OPENING,
  nurseryRecipe,
  REGIONAL_OPENING,
  REVISED_OPENING,
} from '../content/opening';
import type { MachineData, MachineKind } from '../contracts/factory';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldCommand } from '../contracts/world';
import { makeBuilding } from './construction';
import { quantity } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { newMachine } from './factory';
import { preparePlayerSave } from './player-save';
import { loadPlayerSave } from './rebalanced-save';
import { waterVolume } from './water';

const PLANTER = 'planter';
const TRAY = 'seedling-tray';
const NURSERY = 'nursery-1';
const { id: growing, seconds, water: litres = 0 } = nurseryRecipe(REGIONAL_OPENING)!;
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

function add(
  snapshot: SimulationSnapshot,
  id: string,
  kind: MachineKind,
  column: number,
  row: number,
): MachineData {
  const building = makeBuilding(DEFINITION, id, kind, { column, row }, 0);
  const machine = newMachine(kind, id, null);
  snapshot.entities.push({
    id,
    kind: 'building',
    transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
    building,
    machine,
  });
  return machine;
}

/** Hand a building water from the lake, as a pump would have. */
function supply(snapshot: SimulationSnapshot, id: string, volume: number, quality = 100): void {
  const [lake] = snapshot.resources.environment!.sources;
  machineIn(snapshot, id).utility!.water = [{ source: lake.id, volume, quality }];
  lake.extracted += volume;
  lake.volume -= volume;
}

/** A nursery on a turbine, in reach of a player who carries planters. */
function garden(planters: number, water: number): SimulationSnapshot {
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
  add(snapshot, 'turbine', 'wind-turbine', 5, 9);
  add(snapshot, NURSERY, 'nursery', 8, 8);
  snapshot.resources.factory!.connections = [
    { id: 'cable', from: 'turbine', fromPort: 'power', to: NURSERY, toPort: 'power' },
  ];
  if (planters) bagIn(snapshot).slots[0] = { item: PLANTER, quantity: planters };
  if (water) supply(snapshot, NURSERY, water);
  return snapshot;
}

const run = (sim: Simulation, time: number) => {
  for (let tick = 0; tick < time * 20; tick++) sim.step(still);
};

const order = (sim: Simulation, command: WorldCommand) =>
  sim.step(still, [command]).commandResults[0];

const load = (sim: Simulation, item: string, count: number) =>
  order(sim, {
    type: 'factory-transfer',
    target: NURSERY,
    buffer: 'input',
    direction: 'load',
    item,
    quantity: count,
  });

const nursery = (sim: Simulation) => machineIn(sim.capture(), NURSERY);

const lake = (sim: Simulation) => sim.capture().resources.environment!.sources[0];

const bag = (sim: Simulation, item: string) => quantity(bagIn(sim.capture()), item);

/** Saving checks every litre against the lake it came from. */
function reload(sim: Simulation): Simulation {
  const saved = preparePlayerSave(savedCopy(sim.capture()));
  const next = new Simulation(saved.definition, { snapshot: saved });
  owned.push(next);
  assert.deepEqual(next.capture(), sim.capture());
  return next;
}

test('a nursery turns each planter into a seedling tray and uses up its water', () => {
  let sim = start(garden(3, litres * 2));
  assert(load(sim, PLANTER, 3).accepted);
  run(sim, seconds / 2);
  assert.equal(nursery(sim).status, 'working');
  // Water set aside for a tray still belongs to the lake until the tray is done.
  assert.equal(waterVolume(nursery(sim).utility!.clean), litres);
  assert.equal(lake(sim).consumed, 0);
  sim = reload(sim);
  run(sim, seconds * 1.6);
  const { input, output, utility, status } = nursery(sim);
  assert.equal(quantity(output, TRAY), 2);
  assert.equal(quantity(input, PLANTER), 1);
  assert.equal(waterVolume([...utility!.water, ...utility!.clean]), 0);
  assert(Math.abs(lake(sim).consumed - litres * 2) < 1e-6);
  assert.equal(sim.capture().resources.productionTotals[TRAY], 2);
  // The third planter needs the player to bring water.
  assert.equal(status, 'missing-input');
  assert(order(sim, { type: 'factory-collect-output', target: NURSERY }).accepted);
  assert.equal(bag(sim, TRAY), 2);
  reload(sim);
});

test('a nursery with some water only waits for the rest, without raising an alert', () => {
  const sim = start(garden(1, litres / 2));
  assert(load(sim, PLANTER, 1).accepted);
  run(sim, 5);
  assert.equal(nursery(sim).status, 'idle');
  assert.deepEqual(sim.view.factory!.alerts, []);
});

test('piped water reaches a waiting nursery only when it is clean', () => {
  for (const quality of [40, 100]) {
    const snapshot = garden(1, 0);
    add(snapshot, 'tank', 'water-tank', 11, 9);
    supply(snapshot, 'tank', 200, quality);
    snapshot.resources.environment!.connections = [
      { id: 'joint', from: 'tank', output: 'left', to: NURSERY, input: 'right' },
    ];
    snapshot.resources.environment!.automaticConnections = true;
    const sim = start(snapshot);
    assert(load(sim, PLANTER, 1).accepted);
    run(sim, seconds + 20);
    const clean = quality === 100;
    assert.equal(quantity(nursery(sim).output, TRAY), clean ? 1 : 0);
    // It keeps its tank full for the next tray.
    const { water } = nursery(sim).utility!;
    assert(Math.abs(waterVolume(water) - (clean ? UTILITIES.nursery.litres : 0)) < 0.01);
  }
});

test('belts and storage feed a nursery from behind and take its trays from the front', () => {
  const snapshot = garden(0, litres);
  const stock = add(snapshot, 'planters', 'item-storage', 9, 6);
  stock.input.slots[0] = { item: PLANTER, quantity: 1 };
  stock.input.slots[1] = { item: 'plate', quantity: 5 };
  add(snapshot, 'trays', 'item-storage', 9, 11);
  const sim = start(snapshot);
  run(sim, seconds + 10);
  const saved = sim.capture();
  assert.equal(quantity(machineIn(saved, 'trays').input, TRAY), 1);
  // Only what it grows leaves the storage behind it.
  assert.equal(quantity(machineIn(saved, 'planters').input, 'plate'), 5);
});

test('a nursery takes planters and nothing else', () => {
  const snapshot = garden(1, litres);
  bagIn(snapshot).slots[1] = { item: 'plate', quantity: 1 };
  const sim = start(snapshot);
  assert(!load(sim, 'plate', 1).accepted);
  assert(load(sim, PLANTER, 1).accepted);
});

test('removing a nursery returns its planter and water, or the finished tray', () => {
  const early = start(garden(1, litres * 2));
  assert(load(early, PLANTER, 1).accepted);
  run(early, seconds / 2);
  assert(!order(early, { type: 'factory-dismantle', target: NURSERY }).accepted);
  assert(order(early, { type: 'factory-dismantle', target: NURSERY, confirmed: true }).accepted);
  assert.equal(bag(early, PLANTER), 1);
  assert.equal(bag(early, 'nursery'), 1);
  assert.equal(lake(early).returned, litres * 2);
  assert.equal(lake(early).consumed, 0);
  reload(early);

  // With its output full, a finished tray waits in the machine.
  const snapshot = garden(1, litres);
  const { stackLimit } = REGIONAL_OPENING.content.items[TRAY];
  const { output } = machineIn(snapshot, NURSERY);
  output.slots = output.slots.map(() => ({ item: TRAY, quantity: stackLimit }));
  const late = start(snapshot);
  assert(load(late, PLANTER, 1).accepted);
  run(late, seconds + 1);
  assert.equal(nursery(late).status, 'blocked');
  assert(order(reload(late), { type: 'factory-dismantle', target: NURSERY }).accepted);
  assert(order(late, { type: 'factory-dismantle', target: NURSERY }).accepted);
  assert.equal(bag(late, TRAY), stackLimit * 4 + 1);
  assert(Math.abs(lake(late).consumed - litres) < 1e-6);
  reload(late);
});

test('removing a building beside a working nursery leaves the water for its tray', () => {
  const snapshot = garden(1, litres * 2);
  add(snapshot, 'tank', 'water-tank', 11, 9);
  const sim = start(snapshot);
  assert.equal(sim.capture().resources.environment!.connections.length, 1);
  assert(load(sim, PLANTER, 1).accepted);
  run(sim, seconds / 2);
  assert(order(sim, { type: 'factory-dismantle', target: 'tank', confirmed: true }).accepted);
  assert(nursery(sim).job);
  assert(Math.abs(waterVolume(nursery(sim).utility!.clean) - litres) < 1e-6);
  // The tank stood against the player, who is still settling, so this checks only that it loads.
  loadPlayerSave(savedCopy(sim.capture()));
  run(sim, seconds);
  assert.equal(quantity(nursery(sim).output, TRAY), 1);
  assert(Math.abs(lake(sim).consumed - litres) < 1e-6);
  loadPlayerSave(savedCopy(sim.capture()));
});

test('a save with the wrong work or water in a nursery is refused', () => {
  const sim = start(garden(1, litres * 2));
  assert(load(sim, PLANTER, 1).accepted);
  run(sim, 1);
  const saved = sim.capture();

  const other = structuredClone(saved);
  machineIn(other, NURSERY).job!.recipe = 'planter';
  assert.throws(() => preparePlayerSave(other), /fabrication job/);
  const dry = structuredClone(saved);
  const { utility } = machineIn(dry, NURSERY);
  utility!.water[0].volume += utility!.clean[0].volume;
  utility!.clean = [];
  assert.throws(() => preparePlayerSave(dry), /nursery water/);
  const set = structuredClone(saved);
  machineIn(set, NURSERY).recipe = growing;
  assert.throws(() => preparePlayerSave(set), /machine recipe/);

  // A tray that took longer when the game was saved is brought down to today's time.
  machineIn(saved, NURSERY).job!.remaining = seconds * 2;
  assert.throws(() => preparePlayerSave(saved), /fabrication job/);
  assert.equal(machineIn(loadPlayerSave(saved), NURSERY).job!.remaining, seconds);
});

test('only the regional catalogue grows seedlings, and no fabricator runs the recipe', () => {
  for (const { recipes, content } of [LEGACY_OPENING, REVISED_OPENING]) {
    assert(!recipes.some(({ machine }) => machine === 'nursery'));
    for (const item of ['ceramic', PLANTER, TRAY, 'nursery', 'ecology-kit'])
      assert(!Object.hasOwn(content.items, item));
  }
  const recipe = nurseryRecipe(REGIONAL_OPENING)!;
  const everything = REGIONAL_OPENING.technologies.map(({ id }) => id);
  for (const kind of ['basic-fabricator', 'medium-fabricator', 'advanced-fabricator', 'nursery'])
    assert(!machineRunsRecipe(kind, recipe, everything));
});
