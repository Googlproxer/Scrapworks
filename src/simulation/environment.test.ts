import { savedCopy } from '../../tests/support/save-fixture.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import type { WorldDefinition, WorldCommand, QuarterTurn } from '../contracts/world';
import type { WorldResources } from '../contracts/simulation';
import type { MachineKind } from '../contracts/factory';
import {
  OPENING_CONTENT,
  OPENING_TECHNOLOGIES,
  validateOpeningCatalogue,
} from '../content/opening';
import { ENVIRONMENT_SETTINGS as settings, ENVIRONMENT_TECHNOLOGIES } from '../content/environment';
import { emptyInventory, transact } from './domain/inventory';
import { FactorySystem, newMachine, type FactoryContext } from './factory';
import { EnvironmentSystem } from './environment';
import type { SimulationEntity } from './opening-context';
import { newOpening } from './opening';
import { waterVolume, addWater, waterQuality, consumeWater, takeWater } from './water';
import { newWeather, advanceWeather, weatherFactors } from './weather';
import { restoreCells } from './restoration';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { makeBuilding } from './construction';

const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

const own = (sim: Simulation) => {
  owned.push(sim);
  return sim;
};

test('authored coal retains its resource identity through salvage, extraction, presentation and native player saves', () => {
  const map = {
    ...definition(),
    spawn: { x: 3.5, y: 0, z: 1.5 },
    terrain: Array<string>(36).fill('soil'),
    deposits: [
      {
        id: 'coal-source',
        kind: 'coal' as const,
        quantity: 100,
        position: { x: 3, y: 0, z: 3 },
        rotation: 0 as const,
        footprint: { width: 1, depth: 1 },
        collision: { shape: 'cylinder' as const, radius: 0.25, height: 1 },
      },
    ],
  };
  const initial = own(new Simulation(map, { contentVersion: OPENING_CONTENT.version }));
  assert.equal(initial.capture().entities.find((e) => e.deposit)!.deposit!.kind, 'coal');
  assert.equal(
    initial.publish(new Set(), true).mappings.find((e) => e.deposit)!.deposit!.kind,
    'coal',
  );
  initial.step(still, [{ type: 'salvage', target: 'coal-source' }]);
  for (let n = 0; n < 60; n++) initial.step(still);
  initial.step(still, [{ type: 'salvage', target: null }]);
  assert.equal(initial.view.inventory['coal'], 1);
  assert.equal(initial.view.productionTotals['coal'] ?? 0, 0);
  const snapshot = initial.capture();
  for (const t of OPENING_TECHNOLOGIES)
    snapshot.resources.research[t.id] = {
      unlocked: true,
      work: t.seconds,
      consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
    };
  const player = snapshot.entities.find((e) => e.kind === 'player')!;
  player.inventory!.slots[1] = { item: 'extractor', quantity: 1 };
  player.inventory!.slots[2] = { item: 'wind-turbine', quantity: 1 };
  player.inventory!.slots[3] = { item: 'power-connection', quantity: 1 };
  const sim = own(new Simulation(snapshot.definition, { snapshot }));
  assert(
    sim
      .step(still, [
        { type: 'factory-place', equipment: 'extractor', cell: { column: 4, row: 4 }, rotation: 2 },
        {
          type: 'factory-place',
          equipment: 'wind-turbine',
          cell: { column: 0, row: 0 },
          rotation: 0,
        },
      ])
      .commandResults.every((r) => r.accepted),
  );
  const buildings = sim.view.buildings;
  sim.step(still, [
    {
      type: 'factory-connect',
      from: buildings.find((b) => b.buildingId === 'wind-turbine')!.id,
      to: buildings.find((b) => b.buildingId === 'extractor')!.id,
    },
  ]);
  for (let n = 0; n < 42; n++) sim.step(still);
  const saved = preparePlayerSave(sim.capture());
  assert.equal(saved.resources.extractionTotals['coal'], 5);
  assert.equal(saved.resources.productionTotals['coal'] ?? 0, 0);
  assert.equal(
    saved.entities.find((e) => e.machine?.deposit)!.machine!.output.slots[0]!.item,
    'coal',
  );
  const restored = own(new Simulation(saved.definition, { snapshot: saved }));
  assert.equal(restored.view.deposits[0].kind, 'coal');
  const invalid = structuredClone(saved);
  invalid.entities.find((e) => e.deposit)!.deposit!.kind = 'scrap';
  assert.throws(() => preparePlayerSave(invalid));
});

function definition(): WorldDefinition {
  const terrain = Array<string>(36).fill('soil');
  for (const i of [12, 13, 34, 35]) terrain[i] = 'water';
  return {
    version: 1,
    id: 'environment-fixture',
    grid: { origin: { x: 0, z: 0 }, columns: 6, rows: 6, metresPerCell: 2 },
    terrain,
    spawn: { x: 3, y: 0, z: 1 },
    deposits: [],
    blockers: [],
  };
}

function researchedWaterSnapshot() {
  const initial = own(new Simulation(definition(), { contentVersion: OPENING_CONTENT.version })),
    snapshot = initial.capture();
  for (const t of OPENING_TECHNOLOGIES) {
    snapshot.resources.research[t.id] = {
      unlocked: true,
      work: t.seconds,
      consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
    };
  }
  return snapshot;
}

test('pipe placement turns toward a feeding neighbour and leaves closed sides closed through native restoration', () => {
  const snapshot = researchedWaterSnapshot();
  snapshot.entities.find((e) => e.kind === 'player')!.inventory!.slots[0] = {
    item: 'pipe',
    quantity: 4,
  };
  const sim = own(new Simulation(snapshot.definition, { snapshot }));
  assert(
    sim
      .step(still, [
        { type: 'factory-place', equipment: 'pipe', cell: { column: 2, row: 0 }, rotation: 0 },
        { type: 'factory-place', equipment: 'pipe', cell: { column: 2, row: 1 }, rotation: 1 },
        { type: 'factory-place', equipment: 'pipe', cell: { column: 3, row: 1 }, rotation: 1 },
        { type: 'factory-place', equipment: 'pipe', cell: { column: 3, row: 2 }, rotation: 2 },
      ])
      .commandResults.every((r) => r.accepted),
  );
  const a = sim.view.buildings.find((b) => b.cell.row === 0)!,
    b = sim.view.buildings.find((b) => b.cell.row === 1 && b.cell.column === 2)!,
    c = sim.view.buildings.find((b) => b.cell.row === 1 && b.cell.column === 3)!;
  assert.equal(sim.view.inventory['pipe'] ?? 0, 0);
  assert.deepEqual([a.rotation, a.pipeTurn, b.rotation, b.pipeTurn], [0, 'straight', 0, 'right']);
  assert.deepEqual(
    sim.view.factory!.environment!.connections.map((link) => [
      link.from,
      link.output,
      link.to,
      link.input,
      link.bidirectional,
    ]),
    [
      [a.id, 'front', b.id, 'back', true],
      [b.id, 'right', c.id, 'back', true],
    ],
  );
  for (let n = 0; n < 90; n++) sim.step({ x: 1, z: 0, sprint: false });
  assert(sim.view.player.position.x > 7, 'The native player passes through the pipe cell');
  const saved = preparePlayerSave(sim.capture()),
    restored = own(new Simulation(saved.definition, { snapshot: saved }));
  assert.equal(saved.resources.environment!.connections.length, 2);
  assert.deepEqual(restored.capture(), saved);
});

test('legacy branching pipes load as junctions and old elbow routes keep their world sides and water', () => {
  const legacy = researchedWaterSnapshot();

  const add = (id: string, column: number, row: number, rotation: QuarterTurn = 0) => {
    const building = makeBuilding(legacy.definition, id, 'pipe', { column, row }, rotation);
    const record = {
      id,
      kind: 'building' as const,
      building,
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      machine: newMachine('pipe', id, null),
    };
    legacy.entities.push(record);
    return record;
  };

  const branch = add('branch', 3, 2);
  const elbow = add('elbow', 4, 2);
  add('west', 2, 2, 1);
  add('north', 3, 3);
  add('south', 3, 1);
  add('end', 4, 3);
  const state = legacy.resources.environment!;
  delete state.automaticConnections;
  state.connections = [
    { id: 'legacy-west', from: 'west', output: 'front', to: 'branch', input: 'left' },
    { id: 'legacy-north', from: 'branch', output: 'front', to: 'north', input: 'back' },
    { id: 'legacy-south', from: 'south', output: 'front', to: 'branch', input: 'back' },
    { id: 'legacy-east', from: 'branch', output: 'right', to: 'elbow', input: 'left' },
    { id: 'legacy-end', from: 'elbow', output: 'front', to: 'end', input: 'back' },
  ];
  for (const pipe of [branch, elbow]) {
    const [source] = state.sources;
    pipe.machine.utility!.water = [{ source: source.id, volume: 3, quality: 70 }];
    source.extracted += 3;
    source.volume -= 3;
  }
  const migrated = own(
    new Simulation(legacy.definition, { snapshot: preparePlayerSave(legacy) }),
  ).capture();

  const restored = (id: string) => migrated.entities.find((e) => e.id === id)!;

  assert.equal(restored('branch').building!.buildingId, 'pipe-junction');
  assert.equal(restored('elbow').building!.buildingId, 'pipe');
  assert.equal(restored('elbow').building!.pipeTurn, 'left');
  assert.deepEqual(restored('branch').machine!.utility!.water, branch.machine.utility!.water);
  assert.deepEqual(restored('elbow').machine!.utility!.water, elbow.machine.utility!.water);
  assert.deepEqual(migrated.resources.environment!.sources, state.sources);
  assert.deepEqual(
    migrated.resources.environment!.connections.map((link) => link.id).sort(),
    state.connections.map((link) => link.id).sort(),
  );
  assert(migrated.resources.environment!.connections.every((link) => link.bidirectional));
  assert.equal(branch.building.buildingId, 'pipe');
  assert.deepEqual(
    own(new Simulation(migrated.definition, { snapshot: preparePlayerSave(migrated) })).capture(),
    migrated,
  );
});

function fixture() {
  const world = definition(),
    resources: WorldResources = {
      worldId: world.id,
      playerId: 'player',
      tick: 0,
      stepSeconds: 0.05,
      nextEntityId: 100,
      research: {},
      productionTotals: {},
      extractionTotals: {},
      factory: { connections: [] },
    };
  for (const t of OPENING_TECHNOLOGIES)
    resources.research[t.id] = {
      unlocked: true,
      work: t.seconds,
      consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
    };
  const player: SimulationEntity = {
    id: 'player',
    kind: 'player',
    slot: 0,
    generation: 0,
    dirty: 0,
    transform: { position: { ...world.spawn }, moving: false, sprinting: false, facing: 0 },
    inventory: emptyInventory(),
    opening: newOpening(),
    equipment: { tool: null },
  };
  const machines: SimulationEntity[] = [],
    entities = new Map([[player.id, player]]);
  const context: FactoryContext = {
    definition: world,
    resources,
    player,
    machines,
    piles: [],
    get: (id) => entities.get(id),
    mark: () => undefined,
    allocateId: (prefix) => `${prefix}:${resources.nextEntityId++}`,
    add: (data) => {
      const e = { ...data, slot: entities.size, generation: 0, dirty: 0 };
      entities.set(e.id, e);
      machines.push(e);
    },
    remove: (id) => {
      entities.delete(id);
      const i = machines.findIndex((e) => e.id === id);
      if (i >= 0) machines.splice(i, 1);
    },
    deposits: () => [],
  };
  const factory = new FactorySystem(context),
    environment = new EnvironmentSystem(context);

  const add = (kind: MachineKind, x: number, z: number) => {
    const id = `machine:${machines.length}`,
      position = { x: x * 2 + 1, y: 0, z: z * 2 + 1 };
    const entity: SimulationEntity = {
      id,
      kind: 'building',
      slot: machines.length + 1,
      generation: 0,
      dirty: 0,
      building: {
        id,
        buildingId: kind,
        position,
        cell: { column: x, row: z },
        rotation: 0,
        footprint: { width: 1, depth: 1 },
      },
      machine: newMachine(kind, id, null),
    };
    machines.push(entity);
    entities.set(id, entity);
    environment.invalidate();
    return entity;
  };

  const fill = (
    entity: SimulationEntity,
    volume: number,
    quality = 100,
    source = resources.environment!.sources[0],
  ) => {
    source.volume -= volume;
    source.extracted += volume;
    addWater(entity.machine!.utility!.water, [{ source: source.id, volume, quality }]);
  };

  const connect = (a: SimulationEntity, b: SimulationEntity) =>
    resources.factory!.connections.push({
      id: `power:${resources.nextEntityId++}`,
      from: a.id,
      fromPort: 'power',
      to: b.id,
      toPort: 'power',
    });

  const tick = (count = 1) => {
    // Fixtures edit records directly, so rebuild before and write back after.
    factory.layoutChanged();
    for (let i = 0; i < count; i++) {
      factory.step(0.05);
      factory.finishStep(0.05);
      resources.tick++;
    }
    factory.release();
  };

  const begin = (delta: number) => {
    environment.release();
    environment.begin(delta);
    environment.release();
  };

  return {
    world,
    resources,
    player,
    machines,
    context,
    factory,
    environment,
    add,
    fill,
    connect,
    begin,
    tick,
  };
}

test('paid restoration catalogue is obtainable without coal and every assembly conserves solid value', () => {
  validateOpeningCatalogue();
  assert.equal(ENVIRONMENT_TECHNOLOGIES.length, 5);
  assert.deepEqual(ENVIRONMENT_TECHNOLOGIES.find((t) => t.id === 'greenhouse')!.requires, [
    'water-treatment',
    'storage',
  ]);
  assert.equal(
    ENVIRONMENT_TECHNOLOGIES.filter((t) =>
      ['storage', 'water-treatment', 'greenhouse'].includes(t.id),
    ).reduce((n, t) => n + t.costs[0].quantity, 0),
    18,
  );
  assert.equal(OPENING_CONTENT.items.coal.solidValue, 0);
});
test('frontier saturates nearby cells before spending excess farther out and health persists', () => {
  const health = [99, 0, 0];
  restoreCells(health, 3, [{ id: 'a', cell: 0, positive: 11, negative: 0 }]);
  assert.deepEqual(health, [100, 10, 0]);
  restoreCells(health, 3, []);
  assert.deepEqual(health, [100, 10, 0]);
  const ring = [0, 100, 99, 100, 100, 100, 100, 100, 100];
  restoreCells(ring, 3, [{ id: 'a', cell: 1, positive: 20, negative: 0 }]);
  assert.equal(ring[0], 19);
  assert.equal(ring[2], 100);
});
test('idle utilities leave health unchanged and do not alter pollution-only or mixed restoration', () => {
  const idle = Array.from({ length: 50 }, (_, cell) => ({
    id: `idle-${cell}`,
    cell,
    positive: 0,
    negative: 0,
  }));
  const untouched = [0, 25, 50, 75, 100, 30, 60, 90, 10];
  const original = [...untouched];
  restoreCells(untouched, 3, idle);
  assert.deepEqual(untouched, original);
  for (const active of [
    [{ id: 'coal', cell: 4, positive: 0, negative: 18 }],
    [
      { id: 'green', cell: 4, positive: 20, negative: 0 },
      { id: 'coal', cell: 4, positive: 0, negative: 18 },
    ],
  ]) {
    const expected = [...original],
      actual = [...original];
    restoreCells(expected, 3, active);
    restoreCells(actual, 3, [...idle, ...active].reverse());
    assert.deepEqual(actual, expected);
  }
  const polluted = Array<number>(9).fill(50);
  restoreCells(polluted, 3, [{ id: 'coal', cell: 4, positive: 0, negative: 18 }]);
  assert.deepEqual(polluted, Array<number>(9).fill(48));
});

test('overlapping contributors share capped gaps without minting influence or depending on input order', () => {
  const input = [
      { id: 'a', cell: 1, positive: 8, negative: 0 },
      { id: 'b', cell: 1, positive: 2, negative: 0 },
    ],
    a = [0, 99, 0],
    b = [...a];
  restoreCells(a, 3, input);
  restoreCells(b, 3, [...input].reverse());
  assert.deepEqual(a, b);
  assert(Math.abs(a.reduce((n, h) => n + h, 0) - 109) < 1e-8);
  assert.equal(a[1], 100);
});
test('positive influence fully offsets local negative influence; clamping never creates pollution debt', () => {
  const health = [100];
  restoreCells(health, 1, [
    { id: 'coal', cell: 0, positive: 0, negative: 20 },
    { id: 'green', cell: 0, positive: 20, negative: 0 },
  ]);
  assert.equal(health[0], 100);
  restoreCells(health, 1, [{ id: 'coal', cell: 0, positive: 0, negative: 1000 }]);
  assert.equal(health[0], 0);
  restoreCells(health, 1, [{ id: 'green', cell: 0, positive: 5, negative: 0 }]);
  assert.equal(health[0], 5);
});
test('lake components, source fractions, quality and dismantling preserve exact multi-source ownership', () => {
  const f = fixture(),
    tank = f.add('water-tank', 2, 2),
    pipe = f.add('pipe', 3, 2);
  assert.equal(f.resources.environment!.sources.length, 2);
  f.fill(tank, 12, 20);
  f.fill(tank, 8, 100, f.resources.environment!.sources[1]);
  assert.equal(waterQuality(tank.machine!.utility!.water), 52);
  const consumed = consumeWater(f.resources.environment!.sources, tank.machine!.utility!.water, 5);
  assert.equal(waterVolume(consumed), 5);
  assert.equal(f.resources.environment!.sources[0].consumed, 3);
  assert.equal(f.resources.environment!.sources[1].consumed, 2);
  f.fill(pipe, 4, 75, f.resources.environment!.sources[1]);
  pipe.machine!.enabled = false;
  f.resources.environment!.connections.push({
    id: 'network',
    from: tank.id,
    to: pipe.id,
    output: 'right',
    input: 'left',
  });
  f.environment.detach(tank);
  assert.equal(waterVolume(tank.machine!.utility!.water), 0);
  assert.equal(waterVolume(pipe.machine!.utility!.water), 0);
  assert.equal(f.resources.environment!.sources[0].volume, 1997);
  assert.equal(f.resources.environment!.sources[1].volume, 1998);
});

test('mixing bounds quality pools and repeated microscopic splits preserve every positive litre', () => {
  const bypass: import('../contracts/environment').WaterBatch[] = [];
  addWater(bypass, [
    { source: 'lake', volume: 0.1, quality: 100 },
    { source: 'lake', volume: 0.2, quality: 100 },
  ]);
  assert.equal(
    bypass[0].quality,
    100,
    'Mixing clean water must not create a rounding-only treatment cost',
  );
  const pool: import('../contracts/environment').WaterBatch[] = [],
    received: import('../contracts/environment').WaterBatch[] = [];
  addWater(pool, [
    { source: 'lake', volume: 1, quality: 20 },
    { source: 'lake', volume: 1, quality: 80 },
    { source: 'lake', volume: 0.2, quality: 100 },
  ]);
  for (let n = 0; n < 1000; n++)
    addWater(pool, [{ source: 'lake', volume: 1e-12, quality: n % 100 }]);
  assert.equal(pool.length, 2, 'Clean bypass and mixed untreated pools stay separate');
  const volume = waterVolume(pool),
    quality = waterQuality(pool);
  for (let n = 0; n < 10000; n++) addWater(received, takeWater(pool, 1e-10));
  assert(Math.abs(waterVolume(received) - 1e-6) < 1e-12);
  assert(Math.abs(waterVolume(pool) + waterVolume(received) - volume) < 1e-10);
  addWater(pool, received);
  assert.equal(pool.length, 2);
  assert(Math.abs(waterQuality(pool) - quality) < 1e-9);
});
test('rain-led refill reserves outstanding return space, clamps capacity and has a slow clear-weather floor', () => {
  const f = fixture(),
    tank = f.add('water-tank', 2, 2),
    source = f.resources.environment!.sources[0];
  f.fill(tank, 100);
  f.begin(1);
  assert.equal(source.volume, 1900);
  consumeWater(f.resources.environment!.sources, tank.machine!.utility!.water, 10);
  f.begin(1);
  assert(Math.abs(source.volume - 1900.02) < 1e-8);
  f.resources.environment!.weather.kind = 'rain';
  f.resources.environment!.weather.endTick = 100;
  f.begin(1);
  assert(Math.abs(source.volume - 1902.02) < 1e-8);
  f.environment.detach(tank);
  assert(source.volume <= 2000);
  assert(Math.abs(source.volume - 1992.02) < 1e-8);
});
test('a corner pipe meets the ports on either side across a short foundation step', () => {
  const f = fixture();
  const source = f.add('water-tank', 2, 2);
  const pipe = f.add('pipe', 4, 2);
  const target = f.add('pipe-junction', 4, 1);
  pipe.building = {
    ...pipe.building!,
    rotation: 1,
    pipeTurn: 'right',
    position: { ...pipe.building!.position, y: 0.2 },
  };
  target.building = {
    ...target.building!,
    position: { ...target.building!.position, y: 0.4 },
  };
  f.environment.refreshTopology();
  const linked = f.resources.environment!.connections.map(({ from, to }) => [from, to].sort());
  assert.deepEqual(
    linked.sort(),
    [[source.id, pipe.id].sort(), [pipe.id, target.id].sort()].sort(),
  );
});
test('clean water bypasses treatment without power; dirty water waits for actual allocated work', () => {
  const f = fixture(),
    treatment = f.add('water-treatment', 2, 2);
  f.fill(treatment, 4, 100);
  f.begin(1);
  assert.equal(waterVolume(treatment.machine!.utility!.clean), 4);
  assert.equal(f.environment.demand(treatment), 0);
  f.fill(treatment, 4, 0);
  f.begin(1);
  assert.equal(waterVolume(treatment.machine!.utility!.water), 4);
  f.begin(1);
  assert.equal(f.environment.work(treatment, 1), 160);
  assert.equal(waterVolume(treatment.machine!.utility!.clean), 8);
});

test('facing water buildings couple across a short foundation step and transfer water directly', () => {
  const f = fixture();
  const pump = f.add('water-pump', 2, 1);
  const tank = f.add('water-tank', 4, 1);
  const original = tank.building!;
  tank.building = { ...original, position: { ...original.position, y: 0.3 } };
  f.environment.refreshTopology();
  assert.deepEqual(
    f.resources.environment!.connections.map(({ from, output, to, input }) => [
      from,
      output,
      to,
      input,
    ]),
    [[pump.id, 'right', tank.id, 'left']],
  );
  f.fill(pump, 10, 70);
  f.begin(1);
  assert.equal(waterVolume(tank.machine!.utility!.water), 8);
  assert.equal(waterQuality(tank.machine!.utility!.water), 70);

  tank.building = { ...original, position: { ...original.position, y: 0.6 } };
  f.environment.refreshTopology();
  assert.equal(f.resources.environment!.connections.length, 0);
});
test.each([
  { bypass: 0.1, charge: 4, quality: 0, treated: 0.1, spent: 4 },
  { bypass: 0.15, charge: 4, quality: 0, treated: 0.05, spent: 2 },
  { bypass: 0.05, charge: 2, quality: 0, treated: 0.05, spent: 2 },
  { bypass: 0.1, charge: 2, quality: 50, treated: 0.1, spent: 2 },
  { bypass: 0.2, charge: 4, quality: 0, treated: 0, spent: 0 },
  { bypass: 0.1, charge: 0, quality: 0, treated: 0, spent: 0 },
])(
  'mixed treatment with $bypass L bypass, $charge J available and quality $quality treats $treated L',
  ({ bypass, charge, quality, treated, spent }) => {
    const f = fixture(),
      treatment = f.add('water-treatment', 2, 2),
      battery = f.add('battery', 3, 2);
    f.fill(treatment, bypass, 100);
    f.fill(treatment, 1, quality);
    f.connect(treatment, battery);
    battery.machine!.utility!.charge = charge;

    f.tick();

    const data = treatment.machine!.utility!;
    assert(Math.abs(waterVolume(data.clean) - bypass - treated) < 1e-8);
    assert(Math.abs(waterVolume(data.water) - (1 - treated)) < 1e-8);
    assert(Math.abs(battery.machine!.utility!.charge - (charge - spent)) < 1e-8);
    assert(Math.abs(f.factory.summary().used * 0.05 - spent) < 1e-8);
    assert(data.clean.every((batch) => batch.quality === 100));
    assert(Math.abs(waterVolume(data.clean) + waterVolume(data.water) - (1 + bypass)) < 1e-8);
    assert.equal(f.resources.environment!.sources[0].consumed, 0);
  },
);

test('returning improved water restores lake health without rewarding unchanged circulating water', () => {
  const f = fixture(),
    tank = f.add('water-tank', 2, 2),
    source = f.resources.environment!.sources[0];
  f.fill(tank, 2, 0);
  f.environment.returnWater(tank.machine!.utility!.water, 2, true);
  assert.equal(f.resources.environment!.health[source.cells[0]], 0);
  f.fill(tank, 2, 100);
  f.environment.returnWater(tank.machine!.utility!.water, 2, true);
  assert.equal(f.resources.environment!.health[source.cells[0]], 4);
  assert.equal(source.volume, 2000);
});
test('pipes equalize without pressure, overflow waits for normal capacity, and full systems back up', () => {
  const f = fixture(),
    junction = f.add('pipe-junction', 2, 2),
    normal = f.add('water-tank', 2, 3),
    overflow = f.add('water-tank', 3, 2);
  f.fill(junction, 12);
  junction.machine!.utility!.overflow = 'east';
  f.resources.environment!.connections = [
    { id: 'n', from: junction.id, to: normal.id, output: 'front', input: 'back' },
    { id: 'e', from: junction.id, to: overflow.id, output: 'right', input: 'left' },
  ];
  f.begin(1);
  assert.equal(waterVolume(normal.machine!.utility!.water), 8);
  assert.equal(waterVolume(overflow.machine!.utility!.water), 0);
  f.fill(normal, 192);
  f.begin(1);
  assert.equal(waterVolume(overflow.machine!.utility!.water), 4);
  const a = f.add('pipe', 0, 4),
    b = f.add('pipe', 1, 4);
  f.fill(a, 12);
  f.resources.environment!.connections.push({
    id: 'pipe',
    from: a.id,
    to: b.id,
    output: 'right',
    input: 'left',
  });
  f.begin(0.05);
  assert.equal(waterVolume(a.machine!.utility!.water), 6);
  assert.equal(waterVolume(b.machine!.utility!.water), 6);
  const pump = f.add('water-pump', 0, 1),
    solar = f.add('solar-panel', 0, 0);
  f.connect(pump, solar);
  f.fill(pump, 12);
  f.tick();
  assert.equal(pump.machine!.status, 'blocked');
  assert.equal(pump.machine!.requested, 0);
  consumeWater(f.resources.environment!.sources, pump.machine!.utility!.water, 0.1);
  f.tick();
  assert.equal(pump.machine!.status, 'working');
  assert(Math.abs(waterVolume(pump.machine!.utility!.water) - 12) < 1e-8);
});
test('two straight one-metre pipes retain 12 litres of storage and deliver eight litres per second', () => {
  const f = fixture();
  const source = f.add('water-tank', 1, 1);
  const a = f.add('pipe', 2, 1),
    b = f.add('pipe', 3, 1);
  const sink = f.add('water-tank', 4, 1);
  f.fill(source, 150);
  f.resources.environment!.connections = [
    { id: 'supply', from: source.id, to: a.id, output: 'right', input: 'left' },
    { id: 'straight', from: a.id, to: b.id, output: 'right', input: 'left' },
    { id: 'delivery', from: b.id, to: sink.id, output: 'right', input: 'left' },
  ];
  f.tick(60);
  const before = waterVolume(sink.machine!.utility!.water);
  f.tick(20);
  assert(Math.abs(waterVolume(sink.machine!.utility!.water) - before - 8) < 1e-8);
  sink.machine!.enabled = false;
  f.tick(60);
  for (const pipe of [a, b]) assert(Math.abs(waterVolume(pipe.machine!.utility!.water) - 6) < 1e-8);
});

test('automatic two-ended pipes feed a consumer from either end without changing their shape', () => {
  const f = fixture();
  const left = f.add('water-tank', 1, 3);
  const pipe = f.add('pipe', 2, 3);
  const right = f.add('water-tank', 3, 3);
  const sinkLeft = f.add('greenhouse', 1, 4);
  const sinkRight = f.add('greenhouse', 3, 4);
  f.resources.environment!.connections = [
    {
      id: 'left-pipe',
      from: left.id,
      output: 'right',
      to: pipe.id,
      input: 'back',
      bidirectional: true,
    },
    {
      id: 'pipe-right',
      from: pipe.id,
      output: 'front',
      to: right.id,
      input: 'left',
      bidirectional: true,
    },
    { id: 'left-sink', from: left.id, output: 'front', to: sinkLeft.id, input: 'back' },
    { id: 'right-sink', from: right.id, output: 'front', to: sinkRight.id, input: 'back' },
  ];

  const volume = (entity: SimulationEntity) => waterVolume(entity.machine!.utility!.water);

  sinkLeft.machine!.enabled = false;
  f.fill(left, 4);
  for (let i = 0; i < 30; i++) f.begin(0.05);
  assert(Math.abs(volume(sinkRight) - 4) < 1e-8);
  assert.equal(volume(sinkLeft), 0);
  sinkRight.machine!.enabled = false;
  sinkLeft.machine!.enabled = true;
  f.fill(right, 3);
  for (let i = 0; i < 30; i++) f.begin(0.05);
  assert(Math.abs(volume(sinkLeft) - 3) < 1e-8);
  assert(Math.abs(volume(sinkRight) - 4) < 1e-8);
});

test('seeded weather forecast, event boundaries and renewable floors continue identically after copy', () => {
  const weather = newWeather(),
    copy = structuredClone(weather);
  for (let tick = 0; tick < 15000; tick++) {
    advanceWeather(weather, tick);
    advanceWeather(copy, tick);
    assert.deepEqual(weather, copy);
  }
  const clear = { ...newWeather(), kind: 'clear' as const };
  assert.equal(weatherFactors(clear, 0).windScale, 1);
  const rain = { ...newWeather(), kind: 'rain' as const, endTick: 1000 };
  assert.equal(weatherFactors(rain, 0).windScale, 1.5);
  assert.equal(weatherFactors(rain, 0).daylight, 0.4);
  const calm = { ...newWeather(), kind: 'dunkelflaute' as const, endTick: 1000 };
  assert.equal(weatherFactors(calm, 0).windScale, 0.05);
});
test('battery charging is bounded, lossy and discharges into actual supplied work only', () => {
  const f = fixture(),
    solar = f.add('solar-panel', 2, 0),
    battery = f.add('battery', 3, 0),
    scrubber = f.add('air-scrubber', 4, 0);
  f.connect(solar, battery);
  f.connect(battery, scrubber);
  f.tick(20);
  const charge = battery.machine!.utility!.charge;
  assert(charge > 0 && charge < 600 * settings.batteryEfficiency);
  assert(f.factory.summary().used > 0);
  f.resources.tick = 2400;
  solar.machine!.enabled = false;
  f.tick(20);
  assert(battery.machine!.utility!.charge < charge);
  assert(f.resources.environment!.health.some((h) => h > 0));
  battery.machine!.utility!.charge = settings.batteryJoules;
  f.tick(100);
  assert(battery.machine!.utility!.charge <= settings.batteryJoules);
});
test('coal ramps, supplies storage, needs water/fuel and raw water causes higher actual emissions', () => {
  const measure = (quality: number) => {
    const f = fixture(),
      coal = f.add('coal-generator', 2, 0),
      battery = f.add('battery', 3, 0);
    f.connect(coal, battery);
    f.fill(coal, 24, quality);
    assert(transact(coal.machine!.input, [], [{ item: 'coal', quantity: 2 }], OPENING_CONTENT));
    f.resources.tick = 2400;
    f.tick(10);
    assert.equal(coal.machine!.utility!.phase, 'starting');
    assert(
      coal.machine!.utility!.generated > 0 && coal.machine!.utility!.generated < settings.coalWatts,
    );
    assert(battery.machine!.utility!.charge > 0);
    assert(coal.machine!.utility!.fuelEnergy > 0);
    return (
      f.resources.environment!.health.reduce((n, h) => n + h, 0) + coal.machine!.utility!.negative
    );
  };

  assert(measure(0) > measure(100));
  const f = fixture(),
    coal = f.add('coal-generator', 2, 0),
    scrubber = f.add('air-scrubber', 3, 0);
  f.connect(coal, scrubber);
  f.tick(30);
  assert.equal(coal.machine!.utility!.generated, 0);
});
test('checkpoint latches once, allows later decline, and influence updates only at its cadence', () => {
  const f = fixture(),
    scrubber = f.add('air-scrubber', 1, 1);
  f.resources.environment!.health.fill(100);
  f.resources.environment!.health[0] = 99;
  scrubber.machine!.utility!.positive = 1;
  f.environment.finish();
  assert.equal(f.resources.environment!.completed, false);
  f.resources.tick = 19;
  f.environment.finish();
  assert.equal(f.resources.environment!.completed, true);
  f.resources.environment!.health[0] = 0;
  f.resources.tick = 39;
  f.environment.finish();
  assert.equal(f.resources.environment!.completed, true);
  assert.equal(f.resources.environment!.completedTick, 20);
});

test.each([false, true])(
  'junctions redistribute small branch gaps repeatedly, reversed connections: %s',
  (reverse) => {
    const f = fixture(),
      junction = f.add('pipe-junction', 3, 3),
      north = f.add('greenhouse', 3, 4),
      east = f.add('greenhouse', 4, 3),
      treatment = f.add('water-treatment', 3, 2);
    treatment.building!.rotation = 1;
    f.fill(junction, 12);
    f.fill(north, 11.99);
    f.fill(east, 11.99);
    f.resources.environment!.connections = [
      { id: 'north', from: junction.id, to: north.id, output: 'front', input: 'back' },
      { id: 'east', from: junction.id, to: east.id, output: 'right', input: 'left' },
      { id: 'south', from: junction.id, to: treatment.id, output: 'back', input: 'left' },
    ];
    if (reverse) f.resources.environment!.connections.reverse();

    for (let tick = 1; tick <= 20; tick++) {
      f.begin(0.05);
      const data = treatment.machine!.utility!;
      assert(Math.abs(waterVolume(data.water) + waterVolume(data.clean) - 0.38 * tick) < 1e-8);
      assert(Math.abs(waterVolume(north.machine!.utility!.water) - 12) < 1e-8);
      assert(Math.abs(waterVolume(east.machine!.utility!.water) - 12) < 1e-8);
      assert(Math.abs(waterVolume(junction.machine!.utility!.water) - (12 - 0.4 * tick)) < 1e-8);
      for (const greenhouse of [north, east])
        consumeWater(f.resources.environment!.sources, greenhouse.machine!.utility!.water, 0.01);
    }
  },
);

test.each([false, true])(
  'competing junctions share receiving capacity and redistribute the remainder, reversed connections: %s',
  (reverse) => {
    const f = fixture(),
      a = f.add('pipe-junction', 1, 3),
      b = f.add('pipe-junction', 3, 3),
      shared = f.add('water-tank', 2, 3),
      fallbackA = f.add('water-tank', 1, 4),
      fallbackB = f.add('water-tank', 3, 4),
      next = f.add('water-tank', 1, 5);
    f.fill(a, 6, 25);
    f.fill(a, 6, 100, f.resources.environment!.sources[1]);
    f.fill(b, 12, 100);
    f.fill(shared, 199.9);
    f.resources.environment!.connections = [
      { id: 'a-shared', from: a.id, to: shared.id, output: 'right', input: 'left' },
      { id: 'a-fallback', from: a.id, to: fallbackA.id, output: 'front', input: 'back' },
      { id: 'b-shared', from: b.id, to: shared.id, output: 'left', input: 'right' },
      { id: 'b-fallback', from: b.id, to: fallbackB.id, output: 'front', input: 'back' },
      { id: 'next', from: fallbackA.id, to: next.id, output: 'front', input: 'back' },
    ];
    if (reverse) f.resources.environment!.connections.reverse();

    f.begin(0.05);

    assert(Math.abs(waterVolume(shared.machine!.utility!.water) - 200) < 1e-8);
    for (const fallback of [fallbackA, fallbackB])
      assert(Math.abs(waterVolume(fallback.machine!.utility!.water) - 0.35) < 1e-8);
    assert(Math.abs(waterQuality(fallbackA.machine!.utility!.water) - 62.5) < 1e-8);
    assert.equal(
      waterVolume(next.machine!.utility!.water),
      0,
      'New arrivals cannot cross a second edge',
    );
    for (const source of f.resources.environment!.sources) {
      const buffered = f.machines.reduce(
        (n, e) =>
          n + waterVolume(e.machine!.utility!.water.filter((batch) => batch.source === source.id)),
        0,
      );
      assert(Math.abs(buffered - (source.extracted - source.consumed - source.returned)) < 1e-8);
    }
  },
);

test.each([1e-12, 0.1, 0.6])(
  'ordinary mixed-quality routes conserve source pools with %s L clean water',
  (clean) => {
    const f = fixture(),
      junction = f.add('pipe-junction', 2, 2),
      greenhouse = f.add('greenhouse', 2, 3),
      tank = f.add('water-tank', 3, 2);
    f.fill(junction, 12 - clean, 0);
    f.fill(junction, clean, 100, f.resources.environment!.sources[1]);
    f.resources.environment!.connections = [
      { id: 'normal', from: junction.id, to: greenhouse.id, output: 'front', input: 'back' },
      { id: 'tank', from: junction.id, to: tank.id, output: 'right', input: 'left' },
    ];

    f.begin(0.05);

    assert.equal(waterQuality(greenhouse.machine!.utility!.water), 100);
    assert(waterVolume(greenhouse.machine!.utility!.water) > 0);
    assert(
      Math.abs(
        waterVolume(greenhouse.machine!.utility!.water) +
          waterVolume(tank.machine!.utility!.water) -
          0.4,
      ) < 1e-8,
    );
    for (const source of f.resources.environment!.sources) {
      const buffered = f.machines.reduce(
        (n, e) =>
          n + waterVolume(e.machine!.utility!.water.filter((batch) => batch.source === source.id)),
        0,
      );
      assert(Math.abs(buffered - source.extracted) <= source.extracted * 1e-10);
    }
  },
);

test('source-limited junctions redistribute without duplicating the remaining water', () => {
  const f = fixture(),
    junction = f.add('pipe-junction', 2, 2),
    nearlyFull = f.add('water-tank', 2, 3),
    empty = f.add('water-tank', 3, 2);
  f.fill(junction, 0.25);
  f.fill(nearlyFull, 199.99);
  f.resources.environment!.connections = [
    { id: 'small-gap', from: junction.id, to: nearlyFull.id, output: 'front', input: 'back' },
    { id: 'space', from: junction.id, to: empty.id, output: 'right', input: 'left' },
  ];

  f.begin(0.05);

  assert.equal(waterVolume(junction.machine!.utility!.water), 0);
  assert(Math.abs(waterVolume(nearlyFull.machine!.utility!.water) - 200) < 1e-8);
  assert(Math.abs(waterVolume(empty.machine!.utility!.water) - 0.24) < 1e-8);
});

test('overflow serves the remainder after filling a small normal gap in the same phase', () => {
  const f = fixture(),
    junction = f.add('pipe-junction', 2, 2),
    normal = f.add('water-tank', 2, 3),
    overflow = f.add('water-tank', 3, 2);
  f.fill(junction, 12);
  f.fill(normal, 199.9);
  junction.machine!.utility!.overflow = 'east';
  f.resources.environment!.connections = [
    { id: 'normal', from: junction.id, to: normal.id, output: 'front', input: 'back' },
    { id: 'overflow', from: junction.id, to: overflow.id, output: 'right', input: 'left' },
  ];
  f.begin(0.05);
  assert(Math.abs(waterVolume(normal.machine!.utility!.water) - 200) < 1e-8);
  assert(Math.abs(waterVolume(overflow.machine!.utility!.water) - 0.3) < 1e-8);
});

test.each([
  { quality: 0, throughPipe: false },
  { quality: 0, throughPipe: true },
  { quality: 100, throughPipe: false },
  { quality: 100, throughPipe: true },
])(
  'overflow respects greenhouse eligibility at quality $quality through a full pipe: $throughPipe',
  ({ quality, throughPipe }) => {
    const f = fixture(),
      junction = f.add('pipe-junction', 2, 2),
      greenhouse = f.add('greenhouse', 2, throughPipe ? 4 : 3),
      overflow = f.add('water-treatment', 3, 2),
      pipe = throughPipe ? f.add('pipe', 2, 3) : null;
    f.fill(junction, 12, quality);
    junction.machine!.utility!.overflow = 'east';
    f.resources.environment!.connections = [
      {
        id: 'normal',
        from: junction.id,
        to: pipe?.id ?? greenhouse.id,
        output: 'front',
        input: 'back',
      },
      { id: 'overflow', from: junction.id, to: overflow.id, output: 'right', input: 'left' },
    ];
    if (pipe) {
      f.fill(pipe, 12, quality);
      f.resources.environment!.connections.push({
        id: 'pipe-out',
        from: pipe.id,
        to: greenhouse.id,
        output: 'front',
        input: 'back',
      });
    }

    f.begin(0.05);

    const normalVolume = waterVolume(greenhouse.machine!.utility!.water),
      overflowVolume = waterVolume(overflow.machine!.utility!.water);
    assert(Math.abs(normalVolume - (quality === 100 ? 0.4 : 0)) < 1e-8);
    assert(Math.abs(overflowVolume - (quality === 100 ? 0 : 0.4)) < 1e-8);
    const buffered = f.machines.reduce(
        (n, e) =>
          n + waterVolume(e.machine!.utility!.water) + waterVolume(e.machine!.utility!.clean),
        0,
      ),
      source = f.resources.environment!.sources[0];
    assert(Math.abs(buffered - (source.extracted - source.consumed - source.returned)) < 1e-8);
  },
);

test.each(['greenhouse', 'heated-greenhouse', 'glasshouse'] as const)(
  'a junction sends residual dirty water to overflow after reserving clean water for a %s',
  (kind) => {
    const f = fixture(),
      junction = f.add('pipe-junction', 2, 2),
      greenhouse = f.add(kind, 2, 3),
      overflow = f.add('water-treatment', 3, 2);
    f.fill(junction, 0.1, 100);
    f.fill(junction, 0.4, 0);
    junction.machine!.utility!.overflow = 'east';
    f.resources.environment!.connections = [
      { id: 'normal', from: junction.id, to: greenhouse.id, output: 'front', input: 'back' },
      { id: 'overflow', from: junction.id, to: overflow.id, output: 'right', input: 'left' },
    ];

    f.begin(0.05);

    assert(Math.abs(waterVolume(greenhouse.machine!.utility!.water) - 0.1) < 1e-8);
    assert.equal(waterQuality(greenhouse.machine!.utility!.water), 100);
    assert(Math.abs(waterVolume(overflow.machine!.utility!.water) - 0.3) < 1e-8);
    assert.equal(waterQuality(overflow.machine!.utility!.water), 0);
    assert(Math.abs(waterVolume(junction.machine!.utility!.water) - 0.1) < 1e-8);
  },
);

test('reachable treatment keeps normal priority when it can clean water for a downstream greenhouse', () => {
  const f = fixture(),
    junction = f.add('pipe-junction', 2, 2),
    treatment = f.add('water-treatment', 2, 3),
    greenhouse = f.add('greenhouse', 2, 4),
    overflow = f.add('water-tank', 3, 2);
  f.fill(junction, 12, 0);
  f.fill(treatment, 24, 0);
  junction.machine!.utility!.overflow = 'east';
  f.resources.environment!.connections = [
    { id: 'normal', from: junction.id, to: treatment.id, output: 'front', input: 'back' },
    { id: 'treated', from: treatment.id, to: greenhouse.id, output: 'front', input: 'back' },
    { id: 'overflow', from: junction.id, to: overflow.id, output: 'right', input: 'left' },
  ];

  f.begin(0.05);

  assert.equal(waterVolume(overflow.machine!.utility!.water), 0);
  assert.equal(waterVolume(junction.machine!.utility!.water), 12);
});

test('a shoreline return improves the receiving lake and records conservative cross-source transfers', () => {
  const f = fixture(),
    tank = f.add('water-tank', 2, 2),
    sink = f.add('water-tank', 3, 2),
    [a, b] = f.resources.environment!.sources;
  f.fill(tank, 10, 100, a);
  f.fill(sink, 10, 0, b);
  consumeWater(f.resources.environment!.sources, sink.machine!.utility!.water, 10);
  f.environment.returnWater(tank.machine!.utility!.water, 10, true, b.id);
  assert.equal(a.volume, 1990);
  assert.equal(a.returned, 10);
  assert.equal(a.transferredOut, 10);
  assert.equal(b.volume, 2000);
  assert.equal(b.transferredIn, 10);
  assert(f.resources.environment!.health[b.cells[0]] > 0);
});

test('partially clean treatment retains its throughput cap while reducing actual power work', () => {
  const f = fixture(),
    treatment = f.add('water-treatment', 2, 2);
  f.fill(treatment, 20, 99);
  f.begin(0.05);
  const joules = f.environment.work(treatment, 0.05);
  assert(Math.abs(waterVolume(treatment.machine!.utility!.clean) - 0.2) < 1e-8);
  assert(Math.abs(joules - 0.08) < 1e-8);
});

test('coal transition curtails renewables, charges batteries and eventually stops when disabled', () => {
  const f = fixture(),
    coal = f.add('coal-generator', 2, 0),
    battery = f.add('battery', 3, 0),
    solar = f.add('solar-panel', 4, 0);
  f.connect(coal, battery);
  f.connect(battery, solar);
  f.fill(coal, 24);
  assert(transact(coal.machine!.input, [], [{ item: 'coal', quantity: 2 }], OPENING_CONTENT));
  f.tick(20);
  const summary = f.factory.summary().environment!;
  assert(summary.coalUsed > 0);
  assert(summary.renewableUsed < summary.renewableAvailable);
  assert(battery.machine!.utility!.charge > 0);
  coal.machine!.enabled = false;
  f.tick(200);
  assert.equal(coal.machine!.utility!.phase, 'off');
  assert.equal(coal.machine!.utility!.generated, 0);
});

test('coal fuel and water pay exactly for generated joules and storage credits only net efficient charge', () => {
  const f = fixture(),
    coal = f.add('coal-generator', 2, 0),
    battery = f.add('battery', 3, 0);
  f.connect(coal, battery);
  f.fill(coal, 24);
  assert(transact(coal.machine!.input, [], [{ item: 'coal', quantity: 1 }], OPENING_CONTENT));
  let joules = 0;
  for (let n = 0; n < 100; n++) {
    f.tick();
    joules += coal.machine!.utility!.generated * 0.05;
  }
  const unburned =
    coal.machine!.input.slots.reduce((n, s) => n + (s?.item === 'coal' ? s.quantity : 0), 0) *
      settings.coalJoules +
    coal.machine!.utility!.fuelEnergy;
  assert(Math.abs(settings.coalJoules - unburned - joules) < 1e-6);
  assert(
    Math.abs(f.resources.environment!.sources[0].consumed - joules * settings.coalWaterPerJoule) <
      1e-7,
  );
  assert(Math.abs(battery.machine!.utility!.charge - joules * settings.batteryEfficiency) < 1e-6);
});

test('a full battery allows coal to remain off until an announced renewable shortfall requires forecast restart', () => {
  const f = fixture(),
    coal = f.add('coal-generator', 2, 0),
    battery = f.add('battery', 3, 0),
    wind = f.add('wind-turbine', 4, 0),
    scrubber = f.add('air-scrubber', 5, 0);
  for (const e of [coal, wind, scrubber]) f.connect(battery, e);
  f.fill(coal, 24);
  assert(transact(coal.machine!.input, [], [{ item: 'coal', quantity: 1 }], OPENING_CONTENT));
  battery.machine!.utility!.charge = settings.batteryJoules;
  f.tick();
  assert.equal(coal.machine!.utility!.phase, 'off');
  f.resources.environment!.weather.nextTick = 200;
  f.resources.environment!.weather.nextKind = 'dunkelflaute';
  f.tick();
  assert.equal(f.resources.environment!.weather.kind, 'clear');
  assert.equal(coal.machine!.utility!.phase, 'starting');
  assert(f.factory.summary().environment!.forecastRenewable < 120);
  wind.machine!.enabled = false;
  coal.machine!.enabled = false;
  consumeWater(
    f.resources.environment!.sources,
    coal.machine!.utility!.water,
    waterVolume(coal.machine!.utility!.water),
  );
  f.tick(20);
  assert(battery.machine!.utility!.charge < settings.batteryJoules);
  battery.machine!.utility!.charge = 0;
  f.tick(20);
  assert.equal(f.factory.summary().used, 0);
  assert.equal(scrubber.machine!.status, 'no-power');
});
test('native same-map saves retain attributed water, partial weather, batteries, fuel and frontier budgets', () => {
  const sim = own(new Simulation(definition(), { contentVersion: OPENING_CONTENT.version })),
    snapshot = sim.capture();
  for (const t of OPENING_TECHNOLOGIES) {
    snapshot.resources.research[t.id] = {
      unlocked: true,
      work: t.seconds,
      consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
    };
  }
  const player = snapshot.entities.find((e) => e.kind === 'player')!;
  player.inventory!.slots[0] = { item: 'coal-generator', quantity: 1 };
  player.inventory!.slots[1] = { item: 'battery', quantity: 1 };
  player.inventory!.slots[2] = { item: 'power-connection', quantity: 1 };
  const a = own(new Simulation(snapshot.definition, { snapshot }));
  const commands: WorldCommand[] = [
    {
      type: 'factory-place',
      equipment: 'coal-generator',
      cell: { column: 4, row: 1 },
      rotation: 0,
    },
    { type: 'factory-place', equipment: 'battery', cell: { column: 4, row: 0 }, rotation: 0 },
  ];
  assert(a.step(still, commands).commandResults.every((r) => r.accepted));
  const state = a.capture(),
    coal = state.entities.find((e) => e.building?.buildingId === 'coal-generator')!,
    battery = state.entities.find((e) => e.building?.buildingId === 'battery')!;
  state.resources.factory!.connections = [
    { id: 'fixture-wire', from: coal.id, fromPort: 'power', to: battery.id, toPort: 'power' },
  ];
  coal.machine!.input.slots[0] = { item: 'coal', quantity: 2 };
  const source = state.resources.environment!.sources[0];
  source.volume -= 24;
  source.extracted += 24;
  coal.machine!.utility!.water = [{ source: source.id, volume: 24, quality: 40 }];
  const original = own(new Simulation(state.definition, { snapshot: state }));
  for (let n = 0; n < 7; n++) original.step(still);
  const saved = preparePlayerSave(savedCopy(original.capture()));
  const restored = own(new Simulation(saved.definition, { snapshot: saved }));
  for (let n = 0; n < 200; n++) {
    original.step(still);
    restored.step(still);
  }
  assert.deepEqual(restored.capture(), original.capture());
  const invalid = structuredClone(saved);
  invalid.entities.find((e) => e.id === coal.id)!.machine!.utility!.water[0].volume++;
  assert.throws(() => preparePlayerSave(invalid), /conservation|water|Water/);
});

test('a treatment plant works while clean water runs through it for free, and is blocked once full', () => {
  const f = fixture();
  const treatment = f.add('water-treatment', 2, 2);
  f.tick();
  assert.equal(treatment.machine!.status, 'missing-input');
  f.fill(treatment, 4, 100);
  f.tick();
  assert.equal(treatment.machine!.status, 'working');
  assert.equal(treatment.machine!.requested, 0);
  f.tick(20);
  f.fill(treatment, 20, 100);
  f.tick(200);
  assert(Math.abs(waterVolume(treatment.machine!.utility!.clean) - 24) < 1e-8);
  assert.equal(treatment.machine!.status, 'blocked');
});

test('measures the water crossing full buffers, through pipe runs and only while watched', () => {
  const f = fixture();
  const pump = f.add('water-pump', 0, 1);
  const near = f.add('pipe', 1, 1);
  const middle = f.add('pipe', 2, 1);
  const far = f.add('pipe', 3, 1);
  const outfall = f.add('water-return', 4, 1);
  const chain = [pump, near, middle, far, outfall];
  for (const entity of chain) f.fill(entity, entity.building!.buildingId === 'pipe' ? 6 : 12);
  const { environment } = f;
  f.resources.environment!.connections = chain.slice(1).map((to, at) => ({
    id: `link:${at}`,
    from: chain[at].id,
    to: to.id,
    output: 'right',
    input: 'left',
    ...(at === 1 || at === 2 ? { bidirectional: true as const } : {}),
  }));

  const run = (ticks: number) => {
    for (let n = 0; n < ticks; n++) {
      environment.begin(0.05);
      environment.work(pump, 0.05);
      f.resources.tick++;
    }
  };

  const flows = () =>
    chain.map((entity) => {
      const { in: into, out } = environment.flow(entity);
      return [into, out].map((rate) => Math.round(rate * 10) / 10);
    });

  assert.deepEqual(flows(), Array(5).fill([0, 0]));
  // The outfall drains 4 L/s, so every buffer before it stays full while that much passes.
  run(200);
  const steady = [
    [0, 4],
    [4, 4],
    [4, 4],
    [4, 4],
    [4, 0],
  ];
  assert.deepEqual(flows(), steady);
  assert(waterVolume(pump.machine!.utility!.water) > 11.9);

  // A building that nobody looked at starts from the last tick instead of from nothing.
  environment.unwatch(new Set());
  run(5);
  assert.deepEqual(flows(), steady);

  outfall.machine!.enabled = false;
  environment.release();
  run(40);
  assert.deepEqual(flows(), Array(5).fill([0, 0]));
});

test('publishes the flow of a watched water building and keeps it out of saves', () => {
  const snapshot = researchedWaterSnapshot();
  const [source] = snapshot.resources.environment!.sources;
  for (const [id, column, litres] of [
    ['full', 2, 200],
    ['dry', 4, 0],
  ] as const) {
    const building = makeBuilding(snapshot.definition, id, 'water-tank', { column, row: 0 }, 0);
    const machine = newMachine('water-tank', id, null);
    if (litres) machine.utility!.water = [{ source: source.id, volume: litres, quality: 70 }];
    source.volume -= litres;
    source.extracted += litres;
    snapshot.entities.push({
      id,
      kind: 'building',
      building,
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      machine,
    });
  }
  const sim = own(new Simulation(snapshot.definition, { snapshot: preparePlayerSave(snapshot) }));
  const watched = new Set(['full', 'dry', 'player']);
  assert.deepEqual(sim.inspect(['full'])[0].flow, { in: 0, out: 0 });
  sim.publish(watched, true);
  for (let n = 0; n < 40; n++) sim.step(still);

  const { details } = sim.publish(watched);

  const flow = (id: string) => details.find((detail) => detail.id === id)?.flow;

  assert(flow('full')!.out > 1 && flow('full')!.in === 0);
  assert(Math.abs(flow('dry')!.in - flow('full')!.out) < 1e-8);
  assert.equal(flow('player'), undefined);
  assert(!JSON.stringify(sim.capture()).includes('"flow"'));
});
