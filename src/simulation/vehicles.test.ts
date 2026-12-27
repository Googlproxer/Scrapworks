import { savedCopy } from '../../tests/support/save-fixture.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { REGIONAL_OPENING } from '../content/opening';
import { VEHICLE_REACH } from '../content/vehicles';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldCommand, WorldDefinition } from '../contracts/world';
import { constructionGrid, worldToCell } from '../core/world-grid';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { quantity, transact } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { validateFactoryPlacement } from './factory-placement';
import { preparePlayerSave } from './player-save';
import { SimulationRuntime } from '../session/runtime';

const catalogue = REGIONAL_OPENING;
const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

const own = (sim: Simulation) => {
  owned.push(sim);
  return sim;
};

/** A level 128 m landscape: long enough to reach top speed. */
function landscape(): WorldDefinition {
  return {
    version: 2,
    id: 'vehicles',
    grid: { origin: { x: -64, z: -64 }, columns: 64, rows: 64, metresPerCell: 2 },
    landscape: { defaultElevation: 6, elevation: [], elevationSpacing: 2, water: [] },
    terrain: [],
    spawn: { x: 0, y: 6, z: -50 },
    deposits: [],
    blockers: [],
  };
}

/** A researched regional save holding two buggies and a little cargo. */
function vehicleSave(): SimulationSnapshot {
  const snapshot = own(new Simulation(landscape())).capture();
  for (const technology of catalogue.technologies)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  const player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  assert(
    transact(
      player.inventory!,
      [],
      [
        { item: 'scrap-buggy', quantity: 2 },
        { item: 'plate', quantity: 30 },
      ],
      catalogue.content,
    ),
  );
  rebuildPhysics(snapshot);
  return snapshot;
}

function command(sim: Simulation, value: WorldCommand) {
  return sim.step(still, [value]).commandResults[0];
}

const run = (sim: Simulation, ticks: number, input: Parameters<Simulation['step']>[0] = still) => {
  for (let n = 0; n < ticks; n++) sim.step(input);
};

/** Deploy a buggy just north of the player, facing north. */
function deploy(sim: Simulation): string {
  const player = sim.view.player.position;
  const cell = worldToCell(constructionGrid(sim.definition.grid), {
    ...player,
    z: player.z + 1.5,
  })!;
  const result = command(sim, {
    type: 'factory-place',
    equipment: 'scrap-buggy',
    cell: { column: cell.column - 1, row: cell.row },
    rotation: 0,
  });
  assert.deepEqual(result, { accepted: true, reason: null });
  const vehicle = sim.view.vehicles!.at(-1)!;
  return vehicle.id;
}

test('a deployed buggy settles on its wheels and costs one buggy from the bag', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  assert.equal(sim.view.inventory['scrap-buggy'], 1);
  run(sim, 60);
  const vehicle = sim.view.vehicles!.find((entry) => entry.id === id)!;
  assert(vehicle.position.y > 6.3 && vehicle.position.y < 7.2, `rest height ${vehicle.position.y}`);
  assert(Math.abs(vehicle.rotation.x) < 0.02 && Math.abs(vehicle.rotation.z) < 0.02);
  assert.equal(vehicle.driven, false);
});

test('the player drives a buggy at its arcade top speed, steers, and gets out beside it', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 40);
  assert.deepEqual(command(sim, { type: 'vehicle-enter', target: id }), {
    accepted: true,
    reason: null,
  });
  const start = sim.view.vehicles![0].position;
  run(sim, 60, { ...still, drive: { throttle: 1, steer: 0 } });
  let vehicle = sim.view.vehicles![0];
  assert(vehicle.driven);
  assert(vehicle.position.z - start.z > 20, `travelled ${vehicle.position.z - start.z}`);
  assert(vehicle.speed > 10 && vehicle.speed < 12.6, `speed ${vehicle.speed}`);
  // The seated player rides with the chassis.
  const seat = sim.view.player.position;
  assert(Math.hypot(seat.x - vehicle.position.x, seat.z - vehicle.position.z) < 1e-6);
  run(sim, 30, { ...still, drive: { throttle: 1, steer: 1 } });
  vehicle = sim.view.vehicles![0];
  assert(vehicle.position.x > start.x + 1, 'steering right turns towards +X (east)');
  // Braking stops the buggy within two seconds before it starts to reverse.
  run(sim, 30, { ...still, drive: { throttle: -1, steer: 0 } });
  assert(sim.view.vehicles![0].speed < 1, `speed ${sim.view.vehicles![0].speed}`);
  run(sim, 60);
  assert.deepEqual(command(sim, { type: 'vehicle-exit' }), { accepted: true, reason: null });
  vehicle = sim.view.vehicles![0];
  assert.equal(vehicle.driven, false);
  const player = sim.view.player.position;
  const gap = Math.hypot(player.x - vehicle.position.x, player.z - vehicle.position.z);
  assert(gap > 1 && gap < VEHICLE_REACH, `exit gap ${gap}`);
  // On foot again: walking works and the parked buggy falls asleep.
  run(sim, 20, { x: 1, z: 0, sprint: false });
  assert(sim.view.player.position.x !== player.x);
  run(sim, 100);
  assert(Math.abs(sim.view.vehicles![0].speed) < 0.1);
});

test('a seated driver cannot salvage or build until they get out', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 20);
  command(sim, { type: 'vehicle-enter', target: id });
  assert.equal(command(sim, { type: 'salvage', target: 'anything' }).reason, 'busy');
  assert.equal(
    command(sim, {
      type: 'factory-place',
      equipment: 'scrap-buggy',
      cell: { column: 10, row: 10 },
      rotation: 0,
    }).reason,
    'busy',
  );
  assert.equal(command(sim, { type: 'vehicle-pick-up', target: id }).reason, 'busy');
});

test('a far vehicle is out of reach, and cargo moves between the bag and the hold', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 20);

  const load = (direction: 'load' | 'unload', amount: number) =>
    command(sim, {
      type: 'factory-transfer',
      target: id,
      buffer: 'input',
      direction,
      item: 'plate',
      quantity: amount,
    });

  assert.deepEqual(load('load', 20), { accepted: true, reason: null });
  assert.equal(sim.view.inventory['plate'], 10);
  assert.deepEqual(load('unload', 5), { accepted: true, reason: null });
  assert.equal(sim.view.inventory['plate'], 15);
  const detail = sim.inspect([id])[0].entity.vehicle!;
  assert.equal(quantity(detail.cargo, 'plate'), 15);
  // Walk away beyond reach.
  run(sim, 60, { x: 0, z: -1, sprint: true });
  assert.equal(load('load', 1).reason, 'out-of-reach');
  assert.equal(command(sim, { type: 'vehicle-enter', target: id }).reason, 'out-of-reach');
});

test('deconstruct mode picks a buggy up whole, with its cargo', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 20);
  command(sim, {
    type: 'factory-transfer',
    target: id,
    buffer: 'input',
    direction: 'load',
    item: 'plate',
    quantity: 12,
  });
  assert.equal(sim.view.inventory['plate'], 18);
  assert.deepEqual(command(sim, { type: 'factory-dismantle', target: id }), {
    accepted: true,
    reason: null,
  });
  assert.equal(sim.view.vehicles!.length, 0);
  assert.equal(sim.view.inventory['scrap-buggy'], 2);
  assert.equal(sim.view.inventory['plate'], 30);
});

test('a buggy cannot fill the bag while a handcraft still needs room in it', () => {
  const deployed = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(deployed);
  const snapshot = deployed.capture();
  // One stack of scrap and no free slot: crafting empties its slot, and the plate needs it back.
  const bag = snapshot.entities.find(({ kind }) => kind === 'player')!.inventory!;
  const recipe = catalogue.recipes.find(
    ({ handcraft, outputs }) => handcraft && outputs[0]?.item === 'plate',
  )!;
  bag.slots = bag.slots.map((_, slot) =>
    slot ? { item: 'prybar', quantity: 1 } : { ...recipe.inputs[0] },
  );
  rebuildPhysics(snapshot);
  const sim = own(new Simulation(landscape(), { snapshot }));
  assert(command(sim, { type: 'handcraft-ui', visible: true }).accepted);
  assert(command(sim, { type: 'craft', recipe: recipe.id, quantity: 1 }).accepted);
  const unload: WorldCommand = {
    type: 'factory-transfer',
    target: id,
    buffer: 'input',
    direction: 'unload',
    item: 'plate',
    quantity: 1,
  };
  for (const order of [
    { type: 'vehicle-pick-up', target: id },
    { type: 'factory-dismantle', target: id },
    unload,
  ] as const)
    assert.equal(command(sim, order).reason, 'busy');
  run(sim, 400);
  assert.equal(sim.view.inventory['plate'], 1);
  assert.equal(sim.view.vehicles!.length, 1);
});

test('recovery sets an overturned buggy back on its wheels', () => {
  const save = vehicleSave();
  const sim0 = own(new Simulation(landscape(), { snapshot: save }));
  deploy(sim0);
  run(sim0, 40);
  const snapshot = sim0.capture();
  const entity = snapshot.entities.find((entry) => entry.kind === 'vehicle')!;
  // Upside down, a little above the ground.
  entity.transform!.rotation = { x: 0, y: 0, z: 1, w: 0 };
  entity.transform!.position = { ...entity.transform!.position, y: 7.5 };
  rebuildPhysics(snapshot);
  const sim = own(new Simulation(landscape(), { snapshot }));
  run(sim, 40);
  const upsideDown = sim.view.vehicles![0];
  assert(Math.abs(upsideDown.rotation.z) > 0.9);
  assert.deepEqual(command(sim, { type: 'vehicle-recover', target: upsideDown.id }), {
    accepted: true,
    reason: null,
  });
  run(sim, 60);
  const upright = sim.view.vehicles![0];
  assert(Math.abs(upright.rotation.x) < 0.05 && Math.abs(upright.rotation.z) < 0.05);
});

test('recovering over and over never lifts the buggy into the air', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 40);
  const resting = sim.view.vehicles![0].position.y;
  for (let press = 0; press < 10; press++)
    assert(command(sim, { type: 'vehicle-recover', target: id }).accepted);
  assert(sim.view.vehicles![0].position.y < resting + 1.3);
  run(sim, 60);
  assert(Math.abs(sim.view.vehicles![0].position.y - resting) < 0.05);
});

test('a parked buggy stays on the ground while another one that touched it drives', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const parked = deploy(sim);
  for (let n = 0; n < 40; n++) sim.step({ x: 1, z: 0, sprint: false });
  const driven = deploy(sim);
  let lowest = Infinity;

  const go = (ticks: number, throttle: number | null, steer = 0) => {
    for (let n = 0; n < ticks; n++) {
      sim.step(throttle === null ? still : { ...still, drive: { throttle, steer } });
      const { position } = sim.view.vehicles!.find(({ id }) => id === parked)!;
      lowest = Math.min(lowest, position.y);
    }
  };

  go(40, null);
  assert(command(sim, { type: 'vehicle-enter', target: driven }).accepted);
  go(40, 1, -1);
  go(40, -1, -1);
  go(60, 0.2, -1);
  go(60, -0.2, 1);
  assert(lowest > 6.6, `sank to ${lowest}`);
});

test('a building cannot be placed on a parked buggy', () => {
  const save = vehicleSave();
  const player = save.entities.find((entity) => entity.kind === 'player')!;
  assert(
    transact(player.inventory!, [], [{ item: 'power-pylon', quantity: 1 }], catalogue.content),
  );
  const sim = own(new Simulation(landscape(), { snapshot: save }));
  deploy(sim);
  run(sim, 40);
  const grid = constructionGrid(sim.definition.grid);

  const place = (position: { x: number; z: number }) =>
    ({
      equipment: 'power-pylon',
      cell: worldToCell(grid, { ...sim.view.player.position, ...position })!,
      rotation: 0,
    }) as const;

  const onBuggy = place(sim.view.vehicles![0].position);
  const preview = validateFactoryPlacement(
    sim.definition,
    sim.view,
    onBuggy.equipment,
    onBuggy.cell,
    onBuggy.rotation,
  );
  assert.equal(preview.reason, 'occupied');
  assert.equal(command(sim, { type: 'factory-place', ...onBuggy }).reason, 'occupied');
  const beside = place({ x: sim.view.player.position.x + 2, z: sim.view.player.position.z });
  assert(command(sim, { type: 'factory-place', ...beside }).accepted);
});

test('a save made while driving resumes with the player still seated and driving', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 20);
  command(sim, { type: 'vehicle-enter', target: id });
  run(sim, 30, { ...still, drive: { throttle: 1, steer: 0 } });
  const save = preparePlayerSave(savedCopy(sim.capture()));
  const resumed = own(new Simulation(landscape(), { snapshot: save }));
  assert(resumed.view.vehicles![0].driven);
  const before = resumed.view.vehicles![0].position.z;
  run(resumed, 20, { ...still, drive: { throttle: 1, steer: 0 } });
  assert(resumed.view.vehicles![0].position.z > before + 3);
  assert.deepEqual(command(resumed, { type: 'vehicle-exit' }), { accepted: true, reason: null });
});

test('a parked buggy stays parked after a load', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  deploy(sim);
  run(sim, 60);
  const [parked] = sim.view.vehicles!;
  const save = preparePlayerSave(savedCopy(sim.capture()));
  const resumed = own(new Simulation(landscape(), { snapshot: save }));
  run(resumed, 60);
  const { position } = resumed.view.vehicles![0];
  for (const axis of ['x', 'y', 'z'] as const)
    assert(Math.abs(position[axis] - parked.position[axis]) < 0.02, `${axis} ${position[axis]}`);
});

test('the buggy is researched early and assembled by hand or MiniFab', () => {
  const technology = catalogue.technologies.find((entry) => entry.id === 'personal-transport')!;
  assert.deepEqual(technology.requires, ['basic-fabrication', 'electrical-assembly']);
  const recipe = catalogue.recipes.find((entry) => entry.id === 'assemble-scrap-buggy')!;
  assert.equal(recipe.technology, 'personal-transport');
  assert(recipe.handcraft && recipe.minifab);
});

test('vehicle commands and drive input pass the worker boundary', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 40);
  const envelope = { protocol: 2, generation: 1, revision: 0 };
  const runtime = new SimulationRuntime();
  try {
    assert(
      runtime.handle({ ...envelope, id: 1, operation: 'initialize', definition: landscape() }).ok,
    );
    const fresh = runtime.handle({ ...envelope, id: 2, operation: 'capture' });
    assert(fresh.ok && fresh.capture);
    runtime.dispose();
    const capture = { ...fresh.capture, world: sim.capture() };
    const worker = new SimulationRuntime();
    try {
      assert(
        worker.handle({
          ...envelope,
          id: 3,
          operation: 'initialize',
          definition: landscape(),
          capture,
        }).ok,
      );

      const advance = (
        request: number,
        sequence: number,
        command: WorldCommand | null,
        drive?: { throttle: number; steer: number },
      ) =>
        worker.handle({
          ...envelope,
          id: request,
          operation: 'advance',
          steps: 1,
          input: { x: 0, z: 0, sprint: false, ...(drive ? { drive } : {}) },
          inputSequence: request,
          commands: command ? [{ sequence, command }] : [],
        });

      const entered = advance(4, 1, { type: 'vehicle-enter', target: id });
      assert(entered.ok);
      assert.deepEqual(entered.acknowledgements[0]?.result, { accepted: true, reason: null });
      assert(advance(5, 0, null, { throttle: 1, steer: 0 }).ok);
      for (const command of [
        { type: 'vehicle-recover', target: id },
        { type: 'vehicle-exit' },
      ] as const) {
        const sequence = command.type === 'vehicle-exit' ? 3 : 2;
        const reply = advance(4 + sequence, sequence, command);
        assert(reply.ok, JSON.stringify(reply));
        assert.deepEqual(reply.acknowledgements[0]?.result, { accepted: true, reason: null });
      }
    } finally {
      worker.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test('driving wears tracks under the wheels and a parked buggy leaves no more', () => {
  const sim = own(new Simulation(landscape(), { snapshot: vehicleSave() }));
  const id = deploy(sim);
  run(sim, 60);
  const settled = structuredClone(sim.capture().resources.groundWear ?? {});
  run(sim, 200);
  assert.deepEqual(sim.capture().resources.groundWear ?? {}, settled, 'parked wheels stay put');
  command(sim, { type: 'vehicle-enter', target: id });
  run(sim, 40, { ...still, drive: { throttle: 1, steer: 0 } });
  const wear = sim.capture().resources.groundWear!;
  const cells = Object.values(wear).flatMap((chunk) => Object.values(chunk));
  // Two wheel lanes over roughly 15 m of travel at 0.5 m cells: front and rear share each lane.
  assert(cells.length > 40 && cells.length < 200, `${cells.length} worn cells`);
  assert(Math.max(...cells) > 14, 'front and rear wheels both pass over each lane');
  const packet = sim.publish(new Set());
  assert(packet.groundWear && Object.keys(packet.groundWear.chunks).length > 0);
  const resumed = own(new Simulation(landscape(), { snapshot: preparePlayerSave(sim.capture()) }));
  assert.deepEqual(resumed.capture().resources.groundWear, wear);
  assert(resumed.publish(new Set(), true).groundWear?.full);
});
