import { savedCopy } from '../../tests/support/save-fixture.ts';
import { SCRAP_RETURN_ROUTE, TRANSPORT_CONVEYOR_COUNT } from '../../tests/support/transport-layout';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  OPENING_CONTENT,
  OPENING_RECIPES,
  OPENING_TECHNOLOGIES,
  REVISED_OPENING,
  validateOpeningCatalogue,
} from '../content/opening';
import { buildingCells } from '../content/machinery-spatial';
import {
  emptyTransport,
  facingPorts,
  materialPorts,
  transportTravelTicks,
} from '../content/transport';
import type { PlaceableKind, MachineKind } from '../contracts/factory';
import { ANY_TRANSPORT_FILTER, type MaterialPort } from '../contracts/transport';
import type { WorldResources, SimulationSnapshot } from '../contracts/simulation';
import { validWorldCommand } from '../contracts/world-command';
import { worldFixture } from '../../tests/support/world-fixture';
import { cellCenter, constructionGrid } from '../core/world-grid';
import { makeBuilding } from './construction';
import { emptyInventory, transact, quantity } from './domain/inventory';
import { newMachine, FactorySystem, type FactoryContext } from './factory';
import { newOpening } from './opening';
import type { SimulationEntity } from './opening-context';
import { materialEndpointsAlign } from './transport-topology';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { assertSnapshot } from './capture';
import { validateFactoryPlacement } from './factory-placement';

function fixture() {
  const definition = { ...worldFixture(), blockers: [], deposits: [] };
  const resources: WorldResources = {
    worldId: definition.id,
    playerId: 'player',
    tick: 0,
    stepSeconds: 0.05,
    nextEntityId: 1,
    research: Object.fromEntries(
      OPENING_TECHNOLOGIES.map((t) => [
        t.id,
        {
          unlocked: true,
          work: t.seconds,
          consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
        },
      ]),
    ),
    productionTotals: {},
    extractionTotals: {},
    factory: { connections: [] },
  };
  const player: SimulationEntity = {
    id: 'player',
    kind: 'player',
    slot: 0,
    generation: 0,
    dirty: 0,
    inventory: emptyInventory(),
    equipment: { tool: null },
    opening: newOpening(),
    transform: {
      position: cellCenter(constructionGrid(definition.grid), { column: 5, row: 5 }),
      facing: 0,
      moving: false,
      sprinting: false,
    },
  };
  const entities: SimulationEntity[] = [];
  const context: FactoryContext = {
    player,
    definition,
    resources,
    machines: entities,
    piles: [],
    get: (id) => (id === 'player' ? player : entities.find((e) => e.id === id)),
    mark: () => undefined,
    allocateId: (prefix) => `${prefix}:${resources.nextEntityId++}`,
    add: (data) => entities.push({ ...data, slot: entities.length + 1, generation: 0, dirty: 0 }),
    remove: (id) => {
      const i = entities.findIndex((e) => e.id === id);
      if (i >= 0) entities.splice(i, 1);
    },
    deposits: () => [],
  };
  const factory = new FactorySystem(context),
    transport = factory.transport;

  const add = (kind: PlaceableKind, column: number, row: number, rotation: 0 | 1 | 2 | 3 = 0) => {
    const id = context.allocateId('building'),
      building = makeBuilding(definition, id, kind, { column, row }, rotation);
    const e: SimulationEntity = {
      id,
      kind: 'building',
      slot: entities.length + 1,
      generation: 0,
      dirty: 0,
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      building,
      ...(['conveyor', 'sorter'].includes(kind)
        ? { transport: emptyTransport() }
        : { machine: newMachine(kind as MachineKind, id, null) }),
    };
    entities.push(e);
    factory.construction.add(building);
    return e;
  };

  const expectLink = (
    a: SimulationEntity,
    b: SimulationEntity,
    output: MaterialPort = 'front',
    input: MaterialPort = 'back',
  ) => {
    transport.refreshTopology();
    const edge = resources.factory!.transport!.connections.find(
      (route) =>
        route.from === a.id &&
        route.to === b.id &&
        route.output === output &&
        route.input === input,
    );
    assert(edge, `Missing automatic route from ${a.id}:${output} to ${b.id}:${input}`);
    // Most fixtures start with an established network.
    edge.cooldown = 0;
  };

  const tick = (n = 1) => {
    // Fixtures add buildings and edit belt records directly, so rebuild before and release after.
    transport.invalidate();
    for (let i = 0; i < n; i++) {
      transport.step();
      resources.tick++;
    }
    transport.release();
  };

  const stock = (e: SimulationEntity, item: string, count: number) =>
    assert(transact(e.machine!.output, [], [{ item, quantity: count }], OPENING_CONTENT));

  return {
    definition,
    resources,
    player,
    entities,
    context,
    factory,
    transport,
    add,
    expectLink,
    tick,
    stock,
  };
}

test('transport catalogue conserves paid assembly value and validates direction/commands', () => {
  validateOpeningCatalogue();
  for (const kind of ['conveyor', 'sorter']) {
    const recipe = OPENING_RECIPES.find((r) => r.id === `assemble-${kind}`)!;
    assert.equal(recipe.technology, 'sorting-logistics');
    assert.equal(
      recipe.inputs.reduce((v, s) => v + OPENING_CONTENT.items[s.item].solidValue * s.quantity, 0),
      OPENING_CONTENT.items[kind].solidValue * recipe.outputs[0].quantity,
    );
  }
  const f = fixture(),
    a = f.add('conveyor', 5, 5),
    b = f.add('conveyor', 5, 6);
  assert(facingPorts(a.building!, 'front', b.building!, 'back'));
  assert(!materialEndpointsAlign(a, 'right', b, 'back'));
  assert(
    !validWorldCommand({
      type: 'transport-connect',
      from: a.id,
      output: 'front',
      to: b.id,
      input: 'back',
    }),
  );
  assert(
    !validWorldCommand({
      type: 'transport-configure',
      target: a.id,
      turn: 'straight',
      filters: ['plate'],
    }),
  );
  assert.deepEqual(materialPorts('medium-fabricator').input, ['back', 'left', 'right']);
});

test('aligned machines transfer automatically before conveyor research and respect the transfer interval', () => {
  const f = fixture(),
    source = f.add('extractor', 4, 2),
    target = f.add('recycler', 4, 5);
  delete f.resources.research['sorting-logistics'];
  f.stock(source, 'scrap', 20);
  for (let n = 0; n < 3; n++) {
    f.tick(9);
    assert.equal(quantity(target.machine!.input, 'scrap'), n);
    f.tick();
    assert.equal(quantity(target.machine!.input, 'scrap'), n + 1);
  }
  assert.equal(quantity(source.machine!.output, 'scrap'), 17);
  assert.deepEqual(f.resources.extractionTotals, {});
});

test('items cross a short foundation step on and off a corner belt', () => {
  const f = fixture();
  const source = f.add('extractor', 4, 2);
  const corner = f.add('conveyor', 5, 5);
  const sink = f.add('recycler', 6, 5);
  corner.transport!.turn = 'right';
  corner.building = {
    ...corner.building!,
    position: { ...corner.building!.position, y: 0.3 },
  };
  f.expectLink(source, corner);
  f.expectLink(corner, sink, 'right', 'left');
  f.stock(source, 'scrap', 4);
  f.tick(60);
  assert.equal(quantity(sink.machine!.input, 'scrap'), 4);
});

test('machines can side-load a belt, which keeps going past inputs until its exit faces them', () => {
  const f = fixture();
  const source = f.add('extractor', 4, 2);
  const belt = f.add('conveyor', 5, 5, 1);
  const next = f.add('conveyor', 6, 5, 1);
  const sink = f.add('recycler', 5, 6);
  f.stock(source, 'scrap', 4);
  f.tick(10);
  assert.deepEqual(belt.transport!.units, [
    { item: 'scrap', progress: 0, lane: 0, entry: 'right' },
  ]);
  f.tick(5);
  assert.equal(next.transport!.units.length, 1);
  assert.equal(quantity(sink.machine!.input, 'scrap'), 0);
  assert(!f.transport.summary().connections.some((edge) => edge.to === sink.id));

  f.player.transform!.position = { ...belt.building!.position };
  assert(
    f.transport.command({
      type: 'transport-configure',
      target: belt.id,
      turn: 'left',
      filters: [null, null],
    }).accepted,
  );
  f.tick(9);
  assert.equal(quantity(sink.machine!.input, 'scrap'), 0);
  f.tick();
  assert.equal(quantity(sink.machine!.input, 'scrap'), 1);
  assert(
    f.transport.summary().connections.some((edge) => edge.from === belt.id && edge.to === sink.id),
  );
  assert.equal(next.transport!.units.length, 1);
});

test('placement keeps the selected exit and adds a corner only to the new belt', () => {
  const f = fixture();
  const seed = new Simulation(f.definition, { contentVersion: OPENING_CONTENT.version });
  const snapshot = seed.capture();
  seed.dispose();
  snapshot.resources.research = f.resources.research;
  const player = snapshot.entities.find((entity) => entity.inventory)!;
  player.inventory!.slots[0] = { item: 'conveyor', quantity: 3 };
  player.opening!.toolbar!.slots[0] = 'conveyor';
  const sim = new Simulation(f.definition, { snapshot });
  try {
    const result = sim.step({ x: 0, z: 0, sprint: false }, [
      { type: 'factory-place-active', cell: { column: 12, row: 10 }, rotation: 0 },
      { type: 'factory-place-active', cell: { column: 12, row: 11 }, rotation: 1 },
      { type: 'factory-place-active', cell: { column: 13, row: 11 }, rotation: 0 },
    ]);
    assert(result.commandResults.every((command) => command.accepted));
    const view = sim.view;

    const at = (column: number, row: number) =>
      view.buildings.find((b) => b.cell.column === column && b.cell.row === row)!;

    const first = at(12, 10),
      corner = at(12, 11),
      next = at(13, 11);
    const transport = view.factory!.transport!;

    const turn = (id: string) => transport.segments.find((segment) => segment.id === id)?.turn;

    assert.deepEqual([first.rotation, turn(first.id)], [0, 'straight']);
    assert.deepEqual([corner.rotation, turn(corner.id)], [0, 'right']);
    assert.deepEqual([next.rotation, turn(next.id)], [1, 'left']);
    assert.deepEqual(
      transport.connections.map((edge) => [edge.from, edge.output, edge.to, edge.input]),
      [
        [first.id, 'front', corner.id, 'back'],
        [corner.id, 'right', next.id, 'back'],
      ],
    );
  } finally {
    sim.dispose();
  }
});

test('the placement preview and command snap to a machine port on its actual edge cell', () => {
  const f = fixture();
  const source = f.add('recycler', 5, 2);
  const cell = { column: 6, row: 4 };
  const view = {
    buildings: [source.building!],
    deposits: [],
    player: f.player.transform!,
  };
  const preview = validateFactoryPlacement(f.definition, view, 'conveyor', cell, 1);
  assert.deepEqual([preview.pose?.rotation, preview.pose?.turn], [0, 'right']);
  assert.equal(
    validateFactoryPlacement(f.definition, view, 'conveyor', { ...cell, column: 5 }, 1).pose
      ?.rotation,
    1,
  );
  assert(transact(f.player.inventory!, [], [{ item: 'conveyor', quantity: 1 }], OPENING_CONTENT));
  assert(
    f.factory.command({ type: 'factory-place', equipment: 'conveyor', cell, rotation: 1 }).accepted,
  );
  const belt = f.entities.find((e) => e.transport)!;
  assert.equal(belt.transport!.turn, 'right');
  f.expectLink(source, belt);
  f.stock(source, 'plate', 1);
  f.tick();
  assert.deepEqual(belt.transport!.units, [{ item: 'plate', progress: 0, lane: 0 }]);
});

test('a new belt takes its shape from its feeds and always keeps the chosen exit', () => {
  const exits = [0, 1, 2, 3] as const;

  const shapes = (build: (f: ReturnType<typeof fixture>) => void) => {
    const f = fixture();
    build(f);
    const view = {
      buildings: f.entities.map((e) => e.building!),
      deposits: [],
      player: f.player.transform!,
    };
    return exits.map((exit) => {
      const { pose } = validateFactoryPlacement(
        f.definition,
        view,
        'conveyor',
        { column: 6, row: 4 },
        exit,
      );
      return [pose!.rotation, pose!.turn];
    });
  };

  const straight = exits.map((exit) => [exit, 'straight']);

  assert.deepEqual(
    shapes(() => undefined),
    straight,
  );
  // One side feed bends the belt toward the exit. Aiming back at the feed leaves it straight.
  assert.deepEqual(
    shapes((f) => f.add('conveyor', 6, 3)),
    [
      [0, 'straight'],
      [0, 'right'],
      [2, 'straight'],
      [0, 'left'],
    ],
  );
  // A machine and a sorter facing each other across the tile both join from the side.
  assert.deepEqual(
    shapes((f) => {
      f.add('recycler', 5, 2);
      f.add('sorter', 6, 5, 1);
    }),
    straight,
  );
});

test('feeds from both sides of a straight belt share it, and one keeps flowing without the other', () => {
  const f = fixture();
  const left = f.add('conveyor', 4, 5, 1);
  const right = f.add('conveyor', 6, 5, 3);
  assert(transact(f.player.inventory!, [], [{ item: 'conveyor', quantity: 1 }], OPENING_CONTENT));
  f.player.transform!.position = cellCenter(constructionGrid(f.definition.grid), {
    column: 5,
    row: 3,
  });
  assert(
    f.factory.command({
      type: 'factory-place',
      equipment: 'conveyor',
      cell: { column: 5, row: 5 },
      rotation: 0,
    }).accepted,
  );
  const middle = f.entities.at(-1)!;
  assert.deepEqual([middle.building!.rotation, middle.transport!.turn], [0, 'straight']);
  f.expectLink(left, middle, 'front', 'left');
  f.expectLink(right, middle, 'front', 'right');
  left.transport!.units = [{ item: 'scrap', progress: 5, lane: 0 }];
  right.transport!.units = [{ item: 'wire', progress: 5, lane: 0 }];
  f.tick(20);
  assert.deepEqual(middle.transport!.units.map((unit) => unit.item).sort(), ['scrap', 'wire']);

  assert(f.factory.command({ type: 'factory-dismantle', target: right.id }).accepted);
  f.expectLink(left, middle, 'front', 'left');
});

test('item storage can receive and emit in the same phase without forwarding new arrivals', () => {
  const f = fixture();
  const source = f.add('conveyor', 5, 3);
  const storage = f.add('item-storage', 5, 4);
  const exit = f.add('conveyor', 5, 6);
  f.expectLink(source, storage);
  f.expectLink(storage, exit);
  source.transport!.units = [{ item: 'wire', progress: 5, lane: 0 }];
  f.player.inventory!.slots[0] = { item: 'plate', quantity: 1 };
  assert(
    f.factory.command({
      type: 'factory-transfer',
      target: storage.id,
      buffer: 'input',
      direction: 'load',
      item: 'plate',
      quantity: 1,
      sourceSlot: 0,
    }).accepted,
  );
  f.tick();
  assert.deepEqual(exit.transport!.units, [{ item: 'plate', progress: 0, lane: 0 }]);
  assert.equal(quantity(storage.machine!.input, 'wire'), 1);
  assert.equal(quantity(storage.machine!.input, 'plate'), 0);
  assert.equal(source.transport!.units.length, 0);

  assert(
    f.factory.command({
      type: 'factory-configure',
      target: storage.id,
      enabled: false,
      recipe: null,
    }).accepted,
  );
  source.transport!.units = [{ item: 'scrap', progress: 5, lane: 0 }];
  f.tick(10);
  assert.equal(exit.transport!.units.length, 1);
  assert.equal(source.transport!.units.length, 1);
  assert.equal(source.transport!.status, 'blocked');
  assert(f.factory.command({ type: 'factory-dismantle', target: storage.id }).accepted);
  assert.equal(quantity(f.player.inventory!, 'wire'), 1);
  assert.equal(quantity(f.player.inventory!, 'item-storage'), 1);
  assert.equal(quantity(f.player.inventory!, 'scrap'), 0);
});

test('basic logistics storage can be placed and reopened with intact stock in the active catalogue', () => {
  const { definition } = fixture();
  const catalogue = REVISED_OPENING;
  const initial = new Simulation(definition, { contentVersion: catalogue.content.version });
  const snapshot = initial.capture();
  initial.dispose();
  for (const tech of catalogue.technologies) {
    snapshot.resources.research[tech.id] = {
      unlocked: tech.id !== 'sorting-logistics',
      work: tech.id === 'sorting-logistics' ? 0 : tech.seconds,
      consumed:
        tech.id === 'sorting-logistics'
          ? {}
          : Object.fromEntries(tech.costs.map((s) => [s.item, s.quantity])),
    };
  }
  const bag = snapshot.entities.find((entity) => entity.inventory)!.inventory!;
  bag.slots[0] = { item: 'item-storage', quantity: 1 };
  bag.slots[1] = { item: 'wire', quantity: 7 };
  const sim = new Simulation(definition, { snapshot });
  try {
    const move = { x: 0, z: 0, sprint: false };
    assert(
      sim.step(move, [
        {
          type: 'factory-place',
          equipment: 'item-storage',
          cell: { column: 12, row: 10 },
          rotation: 0,
        },
      ]).commandResults[0].accepted,
    );
    const target = sim.view.buildings.find((b) => b.buildingId === 'item-storage')!.id;
    assert(
      sim.step(move, [
        {
          type: 'factory-transfer',
          target,
          buffer: 'input',
          direction: 'load',
          item: 'wire',
          quantity: 7,
        },
      ]).commandResults[0].accepted,
    );
    const durable = savedCopy(sim.capture());
    const restored = new Simulation(definition, { snapshot: preparePlayerSave(durable) });
    try {
      const machine = restored.capture().entities.find((e) => e.id === target)!.machine!;
      assert.equal(machine.input.slots.length, 8);
      assert.equal(quantity(machine.input, 'wire'), 7);
      assert(
        restored.step(move, [
          {
            type: 'factory-transfer',
            target,
            buffer: 'input',
            direction: 'unload',
            item: 'wire',
            quantity: 7,
          },
        ]).commandResults[0].accepted,
      );
      assert.equal(restored.view.inventory['wire'], 7);
    } finally {
      restored.dispose();
    }
  } finally {
    sim.dispose();
  }
});

test('a T feed joins a straight line and yields its last slot to through stock', () => {
  const f = fixture();
  const back = f.add('conveyor', 5, 4);
  const middle = f.add('conveyor', 5, 5);
  const side = f.add('conveyor', 4, 5, 1);
  const front = f.add('conveyor', 5, 6);
  f.expectLink(middle, front);
  f.expectLink(side, middle, 'front', 'left');
  const state = f.resources.factory!.transport!;
  const through = state.connections.find((edge) => edge.from === back.id)!;
  through.cooldown = 4;
  state.cursors[middle.id] = through.id;
  back.transport!.units = [{ item: 'wire', progress: 4, lane: 0 }];
  side.transport!.units = [{ item: 'scrap', progress: 5, lane: 0 }];
  middle.transport!.units = [{ item: 'plate', progress: 0, lane: 0 }];

  f.tick(3);
  assert.deepEqual(
    middle.transport!.units.map((unit) => unit.item),
    ['plate'],
  );
  assert.equal(side.transport!.units[0].item, 'scrap');
  f.tick();
  assert.deepEqual(
    middle.transport!.units.map((unit) => unit.item),
    ['plate', 'wire'],
  );
  assert.equal(side.transport!.units[0].item, 'scrap');
  f.tick(2);
  assert.deepEqual(
    middle.transport!.units.map((unit) => [unit.item, unit.entry]),
    [
      ['wire', undefined],
      ['scrap', 'left'],
    ],
  );
  assert.equal(side.transport!.units.length, 0);
});

test('a sorter holds the leading belt item until its exact filter has a connected exit', () => {
  const f = fixture();
  const source = f.add('conveyor', 5, 4);
  const sorter = f.add('sorter', 5, 5);
  const side = f.add('conveyor', 6, 5, 1);
  sorter.transport!.filters = ['plate', 'wire', null];
  source.transport!.units = [
    { item: 'scrap', progress: 5, lane: 0 },
    { item: 'wire', progress: 5, lane: 0 },
  ];
  f.tick(20);
  assert.equal(sorter.transport!.status, 'incompatible');
  assert.equal(source.transport!.units.length, 2);
  assert.equal(side.transport!.units.length, 0);

  f.player.transform!.position = { ...sorter.building!.position };
  assert(
    f.transport.command({
      type: 'transport-configure',
      target: sorter.id,
      turn: 'straight',
      filters: ['plate', 'wire', 'scrap'],
    }).accepted,
  );
  f.tick(20);
  assert.equal(source.transport!.units.length, 2);
  const front = f.add('conveyor', 5, 6);
  f.tick(30);
  assert.equal(source.transport!.units.length, 0);
  assert.deepEqual(
    front.transport!.units.map((unit) => unit.item),
    ['scrap'],
  );
  assert.deepEqual(
    side.transport!.units.map((unit) => unit.item),
    ['wire'],
  );
});

test('legacy front-lane stock can drain while new items wait for an exact filter', () => {
  const f = fixture();
  const source = f.add('conveyor', 5, 4);
  const sorter = f.add('sorter', 5, 5);
  const front = f.add('conveyor', 5, 6);
  sorter.transport!.filters = ['plate', 'wire'];
  sorter.transport!.units = [{ item: 'scrap', progress: 5, lane: 2 }];
  source.transport!.units = [{ item: 'scrap', progress: 5, lane: 0 }];
  f.tick(20);
  assert.equal(front.transport!.units.length, 1);
  assert.equal(source.transport!.units.length, 1);
  assert.equal(sorter.transport!.units.length, 0);
});

test('Any lanes alternate for unmatched stock and overflow while skipping full lanes', () => {
  const f = fixture();
  const source = f.add('conveyor', 5, 4);
  const sorter = f.add('sorter', 5, 5);
  const left = f.add('conveyor', 4, 5, 3);
  const right = f.add('conveyor', 6, 5, 1);
  const front = f.add('conveyor', 5, 6);
  f.expectLink(source, sorter);
  f.expectLink(sorter, left, 'left');
  f.expectLink(sorter, right, 'right');
  f.expectLink(sorter, front);
  assert(
    f.transport.command({
      type: 'transport-configure',
      target: sorter.id,
      turn: 'straight',
      filters: [ANY_TRANSPORT_FILTER, 'plate', ANY_TRANSPORT_FILTER],
    }).accepted,
  );
  source.transport!.units = ['plate', 'scrap'].map((item) => ({ item, progress: 5, lane: 0 }));
  f.tick();
  assert.deepEqual(sorter.transport!.units, [{ item: 'plate', progress: 0, lane: 1 }]);
  f.tick(10);
  assert.deepEqual(sorter.transport!.units, [{ item: 'scrap', progress: 0, lane: 0 }]);
  assert.equal(right.transport!.units[0].item, 'plate');

  const packed = (item: string, lane: number, count: number) =>
    Array.from({ length: count }, () => ({ item, lane, progress: 5 }));

  right.transport!.units = packed('plate', 0, 2);
  sorter.transport!.units.push(...packed('plate', 1, 4));
  source.transport!.units = packed('plate', 0, 1);
  f.tick(10);
  assert.deepEqual(sorter.transport!.units.at(-1), { item: 'plate', progress: 0, lane: 2 });
  assert.equal(sorter.transport!.units.filter((unit) => unit.lane === 1).length, 4);

  left.transport!.units = packed('scrap', 0, 2);
  sorter.transport!.units.unshift(...packed('scrap', 0, 4));
  source.transport!.units = packed('plate', 0, 1);
  f.tick(10);
  assert.deepEqual(sorter.transport!.units.at(-1), { item: 'plate', progress: 0, lane: 2 });

  front.transport!.units = packed('wire', 0, 2);
  sorter.transport!.units.unshift(...packed('wire', 2, 3));
  source.transport!.units = ['plate', 'wire'].map((item) => ({ item, progress: 5, lane: 0 }));
  f.tick(20);
  assert.deepEqual(
    source.transport!.units.map((unit) => unit.item),
    ['plate', 'wire'],
  );

  right.transport!.units.pop();
  f.tick(11);
  assert.deepEqual(
    source.transport!.units.map((unit) => unit.item),
    ['wire'],
  );
  assert.deepEqual(sorter.transport!.units.at(-1), { item: 'plate', progress: 5, lane: 1 });
});

test('three Any outputs split a mixed stream in left, right, front order', () => {
  const f = fixture();
  const source = f.add('conveyor', 5, 4);
  const sorter = f.add('sorter', 5, 5);
  const left = f.add('conveyor', 4, 5, 3);
  const right = f.add('conveyor', 6, 5, 1);
  const front = f.add('conveyor', 5, 6);
  f.expectLink(source, sorter);
  f.expectLink(sorter, left, 'left');
  f.expectLink(sorter, right, 'right');
  f.expectLink(sorter, front);
  assert(
    f.transport.command({
      type: 'transport-configure',
      target: sorter.id,
      turn: 'straight',
      filters: [ANY_TRANSPORT_FILTER, ANY_TRANSPORT_FILTER, ANY_TRANSPORT_FILTER],
    }).accepted,
  );

  for (const item of ['scrap', 'wire', 'plate', 'plate', 'scrap', 'wire']) {
    source.transport!.units.push({ item, progress: 5, lane: 0 });
    f.tick(10);
  }

  assert.equal(sorter.transport!.units.length, 0);
  assert.deepEqual(
    left.transport!.units.map((unit) => unit.item),
    ['scrap', 'plate'],
  );
  assert.deepEqual(
    right.transport!.units.map((unit) => unit.item),
    ['wire', 'scrap'],
  );
  assert.deepEqual(
    front.transport!.units.map((unit) => unit.item),
    ['plate', 'wire'],
  );
});

test('two independent material connections can feed the same machinery face', () => {
  const f = fixture();
  const recycler = f.add('recycler', 5, 5);
  const left = f.add('conveyor', 5, 4),
    middle = f.add('conveyor', 6, 4);
  f.expectLink(left, recycler, 'front', 'back-2');
  f.expectLink(middle, recycler, 'front', 'back');
  for (const belt of [left, middle])
    belt.transport!.units = [{ item: 'scrap', progress: 4, lane: 0 }];
  f.tick();
  assert.equal(quantity(recycler.machine!.input, 'scrap'), 2);
  assert.deepEqual(
    f.resources.factory!.transport!.connections.map((edge) => [edge.input, edge.lastItem]),
    [
      ['back-2', 'scrap'],
      ['back', 'scrap'],
    ],
  );
});

test('long chain uses phase-start stock, finite travel and one edge per tick', () => {
  const f = fixture(),
    a = f.add('conveyor', 5, 4),
    b = f.add('conveyor', 5, 5),
    c = f.add('conveyor', 5, 6);
  f.expectLink(a, b);
  f.expectLink(b, c);
  a.transport!.units = [{ item: 'plate', progress: 4, lane: 0 }];
  f.tick();
  assert.equal(a.transport!.units.length, 0);
  assert.equal(b.transport!.units[0].progress, 0);
  assert.equal(c.transport!.units.length, 0);
  f.tick(4);
  assert.equal(c.transport!.units.length, 0);
  f.tick();
  assert.equal(c.transport!.units.length, 1);
  f.tick(1000);
  assert.equal(c.transport!.units[0].progress, 5);
  assert.equal(c.transport!.status, 'disconnected');
});

test('two metres of straight conveyor retain the legacy half-second travel and two units/s service', () => {
  const f = fixture();
  const source = f.add('extractor', 4, 2);
  const first = f.add('conveyor', 5, 5);
  const second = f.add('conveyor', 5, 6);
  const sink = f.add('recycler', 5, 7);
  f.expectLink(source, first);
  f.expectLink(first, second);
  f.expectLink(second, sink, 'front', 'back-2');
  f.stock(source, 'scrap', 20);

  f.tick(); // Feed the first piece at progress zero.
  assert.equal(first.transport!.units[0].progress, 0);
  f.tick(9);
  assert.equal(quantity(sink.machine!.input, 'scrap'), 0);
  f.tick();
  assert.equal(quantity(sink.machine!.input, 'scrap'), 1);
  f.tick(20);
  assert.equal(quantity(sink.machine!.input, 'scrap'), 3);
});

test('strict blocked sorter lanes let wire and residual scrap continue; no fallback/history', () => {
  const f = fixture(),
    source = f.add('recycler', 4, 2),
    sorter = f.add('sorter', 5, 4),
    left = f.add('conveyor', 4, 4, 3),
    right = f.add('conveyor', 6, 4, 1),
    front = f.add('conveyor', 5, 5);
  sorter.transport!.filters = ['plate', 'wire', 'scrap'];
  f.expectLink(source, sorter);
  f.expectLink(sorter, left, 'left');
  f.expectLink(sorter, right, 'right');
  f.expectLink(sorter, front);
  left.transport!.units = Array.from({ length: 2 }, () => ({
    item: 'plate',
    progress: 5,
    lane: 0,
  }));
  sorter.transport!.units = Array.from({ length: 4 }, () => ({
    item: 'plate',
    progress: 5,
    lane: 0,
  }));
  f.stock(source, 'plate', 3);
  f.stock(source, 'wire', 2);
  f.stock(source, 'scrap', 2);
  f.tick(60);
  assert.equal(quantity(source.machine!.output, 'plate'), 3);
  assert.equal(sorter.transport!.units.filter((u) => u.item === 'plate').length, 4);
  assert.equal(right.transport!.units.filter((u) => u.item === 'wire').length, 2);
  assert.equal(front.transport!.units.filter((u) => u.item === 'scrap').length, 2);
  assert.deepEqual(f.resources.productionTotals, {});
  assert.deepEqual(f.resources.extractionTotals, {});
  left.transport!.units = [];
  f.tick(11);
  assert(left.transport!.units.length > 0);
});

test('destination reservations merge fairly and do not depend on entity/edge iteration', () => {
  const create = () => {
    const f = fixture(),
      sink = f.add('recycler', 5, 5),
      a = f.add('extractor', 2, 6, 1),
      b = f.add('extractor', 5, 2);
    f.expectLink(a, sink, 'front', 'left');
    f.expectLink(b, sink);
    f.stock(a, 'scrap', 20);
    f.stock(b, 'scrap', 20);
    sink.machine!.input.slots = [
      { item: 'scrap', quantity: 100 },
      { item: 'scrap', quantity: 99 },
    ];
    return { ...f, sink, a, b };
  };

  const a = create(),
    b = create();
  b.entities.reverse();
  b.resources.factory!.transport!.connections.reverse();
  const winners: string[] = [];
  for (let i = 0; i < 12; i++) {
    for (const f of [a, b]) {
      f.sink.machine!.input.slots[1] = { item: 'scrap', quantity: 99 };
      f.tick(10);
      assert.equal(quantity(f.sink.machine!.input, 'scrap'), 200);
    }
    winners.push(a.resources.factory!.transport!.cursors[a.sink.id]);
  }
  assert.equal(new Set(winners).size, 2);
  assert.equal(quantity(a.a.machine!.output, 'scrap'), 14);
  assert.equal(quantity(a.b.machine!.output, 'scrap'), 14);
  b.resources.factory!.transport!.connections.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(a.resources.factory, b.resources.factory);
  assert.deepEqual(
    a.entities.map((e) => [e.id, e.machine]).sort(),
    b.entities.map((e) => [e.id, e.machine]).sort(),
  );
});

test('filter edits, disconnected contents and full-bag dismantling are atomic', () => {
  const f = fixture(),
    s = f.add('sorter', 5, 5);
  s.transport!.filters = ['plate', 'wire'];
  s.transport!.units = [{ item: 'plate', progress: 7, lane: 0 }];
  const before = structuredClone(s.transport);
  assert.equal(
    f.transport.command({
      type: 'transport-configure',
      target: s.id,
      turn: 'straight',
      filters: ['scrap', 'wire'],
    }).reason,
    'busy',
  );
  assert.deepEqual(s.transport, before);
  f.player.inventory!.slots = Array.from({ length: 24 }, () => ({ item: 'wire', quantity: 100 }));
  assert.equal(f.factory.command({ type: 'factory-dismantle', target: s.id }).reason, 'capacity');
  assert.deepEqual(s.transport, before);
  f.player.inventory = emptyInventory();
  assert(f.transport.command({ type: 'transport-collect', target: s.id }).accepted);
  assert.equal(quantity(f.player.inventory, 'plate'), 1);
  assert(f.factory.command({ type: 'factory-dismantle', target: s.id }).accepted);
  assert.equal(quantity(f.player.inventory, 'sorter'), 1);
  assert.equal(quantity(f.player.inventory, 'scrap'), 0);
  assert(!f.entities.includes(s));
});

test('packed cycles keep exact stock until a real vacancy appears; turns never cross the phase twice', () => {
  const f = fixture(),
    a = f.add('conveyor', 4, 4, 0),
    b = f.add('conveyor', 5, 4, 1),
    c = f.add('conveyor', 5, 3, 2),
    d = f.add('conveyor', 4, 3, 3);
  for (const e of [a, b, c, d]) {
    e.transport!.turn = 'right';
    e.transport!.units = Array.from({ length: 2 }, () => ({ item: 'wire', lane: 0, progress: 4 }));
  }
  // A clockwise square: each right-turn output faces the next belt's back input.
  f.expectLink(a, b, 'right');
  f.expectLink(b, c, 'right');
  f.expectLink(c, d, 'right');
  f.expectLink(d, a, 'right');
  f.tick(50);
  assert.deepEqual(
    [a, b, c, d].map((e) => e.transport!.units.length),
    [2, 2, 2, 2],
  );
  d.transport!.units.pop();
  f.tick();
  assert.deepEqual(
    [a, b, c, d].map((e) => e.transport!.units.length),
    [2, 2, 1, 2],
  );
  assert.equal(
    [a, b, c, d].reduce((n, e) => n + e.transport!.units.length, 0),
    7,
  );
});

test('new production waits for the next phase and direct transfers never credit it twice', () => {
  const f = fixture(),
    wind = f.add('wind-turbine', 1, 4),
    recycler = f.add('recycler', 4, 3),
    sink = f.add('basic-fabricator', 5, 5);
  sink.machine!.enabled = false;
  sink.machine!.recipe = 'mechanical-part';
  f.resources.factory!.connections.push({
    id: 'power',
    from: wind.id,
    fromPort: 'power',
    to: recycler.id,
    toPort: 'power',
  });
  f.expectLink(recycler, sink);
  recycler.machine!.job = {
    recipe: 'recycle-scrap',
    remaining: 0.05,
    inputs: [{ item: 'scrap', quantity: 8 }],
    outputs: [
      { item: 'plate', quantity: 3 },
      { item: 'wire', quantity: 1 },
      { item: 'scrap', quantity: 1 },
    ],
    outputCommitted: false,
  };
  f.factory.step(0.05);
  assert.equal(quantity(sink.machine!.input, 'plate'), 0);
  assert.equal(f.resources.productionTotals['plate'], 3);
  f.factory.step(0.05);
  assert.equal(quantity(sink.machine!.input, 'plate'), 1);
  assert.equal(f.resources.productionTotals['plate'], 3);
  assert.equal(f.resources.productionTotals['scrap'], undefined);
  f.player.transform!.position = { ...sink.building!.position };
  assert(
    f.factory.command({
      type: 'factory-transfer',
      target: sink.id,
      buffer: 'input',
      direction: 'unload',
      item: 'plate',
      quantity: 1,
    }).accepted,
  );
  assert.equal(f.resources.productionTotals['plate'], 3);
});

test('source reservations cannot duplicate units and a changed recipe visibly retains incompatible transit', () => {
  const f = fixture(),
    belt = f.add('conveyor', 5, 4),
    sink = f.add('basic-fabricator', 5, 5);
  sink.machine!.recipe = 'mechanical-part';
  f.expectLink(belt, sink);
  belt.transport!.units = [{ item: 'plate', lane: 0, progress: 5 }];
  sink.machine!.recipe = null;
  f.tick(20);
  assert.equal(belt.transport!.units.length, 1);
  assert.equal(belt.transport!.status, 'incompatible');
  sink.machine!.recipe = 'mechanical-part';
  f.tick();
  assert.equal(belt.transport!.units.length, 0);
  assert.equal(quantity(sink.machine!.input, 'plate'), 1);
  assert.equal(f.transport.summary().connections.length, 1);
  f.tick(100);
  assert.equal(quantity(sink.machine!.input, 'plate'), 1);
});

test('disconnection/teardown retains transit, cleans cursors and prevents ghost transfers', () => {
  const f = fixture(),
    a = f.add('conveyor', 5, 4),
    b = f.add('conveyor', 5, 5);
  f.expectLink(a, b);
  a.transport!.units = [{ item: 'scrap', lane: 0, progress: 5 }];
  f.tick();
  const edge = f.resources.factory!.transport!.connections[0];
  assert.equal(f.resources.factory!.transport!.cursors[b.id], edge.id);
  f.player.transform!.position = { ...b.building!.position };
  assert(
    f.transport.command({
      type: 'transport-configure',
      target: a.id,
      turn: 'left',
      filters: [null, null],
    }).accepted,
  );
  f.tick();
  assert.deepEqual(f.resources.factory!.transport!.cursors, {});
  f.tick(100);
  assert.equal(b.transport!.units.length, 1);
  assert.equal(b.transport!.status, 'disconnected');
  assert(f.factory.command({ type: 'factory-dismantle', target: b.id }).accepted);
  assert.equal(quantity(f.player.inventory!, 'scrap'), 1);
  assert.equal(quantity(f.player.inventory!, 'conveyor'), 1);
  f.tick();
  assert(!f.entities.includes(b));
});

test('compact modular factory fits a recessed machine and independent routing and fabrication ports', () => {
  const f = fixture();
  const extractor = f.add('extractor', 5, 8),
    recycler = f.add('recycler', 7, 11),
    sorter = f.add('sorter', 8, 13),
    basic = f.add('basic-fabricator', 6, 13),
    medium = f.add('medium-fabricator', 9, 12),
    feed = f.add('conveyor', 6, 11);
  basic.machine!.recipe = 'mechanical-part';
  medium.machine!.recipe = 'electrical-part';
  sorter.transport!.filters = ['plate', 'wire'];
  feed.transport!.turn = 'right';
  f.expectLink(extractor, feed);
  f.expectLink(feed, recycler, 'right', 'left');
  f.expectLink(recycler, sorter);
  f.expectLink(sorter, basic, 'left', 'right');
  f.expectLink(sorter, medium, 'right', 'left');
  const route = SCRAP_RETURN_ROUTE;
  let last = sorter,
    output: MaterialPort = 'front';
  for (const [col, row, rotation, turn] of route) {
    const next = f.add('conveyor', col, row, rotation);
    next.transport!.turn = turn;
    f.expectLink(last, next, output);
    last = next;
    output = turn === 'straight' ? 'front' : turn;
  }
  f.expectLink(last, recycler, output, 'back');
  const occupied = f.entities.flatMap((e) => buildingCells(e.building!));
  assert.equal(
    new Set(f.entities.map((e) => `${e.building!.cell.column},${e.building!.cell.row}`)).size,
    f.entities.length,
  );
  assert.equal(new Set(occupied.map((c) => c.column + ',' + c.row)).size, occupied.length);
  assert.equal(
    f.entities.filter((e) => e.building!.buildingId === 'conveyor').length,
    TRANSPORT_CONVEYOR_COUNT,
  );
  assert.equal(
    f.resources.factory!.transport!.connections.filter((c) => c.to === recycler.id).length,
    2,
  );
});

test('the solid ownership ledger includes retained research, committed/pending work and full recovery exactly once', () => {
  const f = fixture(),
    source = f.add('recycler', 4, 3),
    sorter = f.add('sorter', 5, 5),
    sink = f.add('basic-fabricator', 4, 5, 3);
  sorter.transport!.filters = ['plate', 'wire'];
  sink.machine!.recipe = 'mechanical-part';
  f.expectLink(source, sorter);
  f.expectLink(sorter, sink, 'left');
  f.stock(source, 'plate', 20);
  f.stock(source, 'wire', 10);
  f.stock(source, 'scrap', 5);
  sink.machine!.job = {
    recipe: 'mechanical-part',
    remaining: 0,
    inputs: [{ item: 'plate', quantity: 2 }],
    outputs: [{ item: 'mechanical-part', quantity: 1 }],
    outputCommitted: true,
  };
  f.player.equipment!.tool = 'prybar';
  const mini = f.player.opening!.minifab;
  mini.owned = true;
  mini.input = [{ item: 'plate', quantity: 2 }];
  mini.job = { id: 'mini-job', recipe: 'mechanical-part', remaining: 1 };
  mini.output = [{ item: 'wire', quantity: 3 }];
  f.entities.push(
    {
      id: 'ground',
      kind: 'pile',
      slot: 90,
      generation: 0,
      dirty: 0,
      pile: { item: 'scrap', quantity: 7 },
    },
    {
      id: 'deposit',
      kind: 'deposit',
      slot: 91,
      generation: 0,
      dirty: 0,
      deposit: { kind: 'scrap', quantity: 83 },
    },
  );

  const value = (items: readonly { item: string; quantity: number }[]) =>
    items.reduce((n, s) => n + OPENING_CONTENT.items[s.item].solidValue * s.quantity, 0);

  const inventory = (bag: typeof f.player.inventory) =>
    value(bag?.slots.flatMap((s) => (s ? [s] : [])) ?? []);

  const owned = () =>
    inventory(f.player.inventory) +
    (f.player.equipment?.tool ? OPENING_CONTENT.items[f.player.equipment.tool].solidValue : 0) +
    (mini.owned ? value(OPENING_RECIPES.find((r) => r.id === 'base-minifab')!.inputs) : 0) +
    value(mini.input) +
    value(mini.output) +
    value(f.player.opening!.handcraft?.inputs ?? []) +
    f.resources.factory!.connections.length * OPENING_CONTENT.items['power-connection'].solidValue +
    Object.values(f.resources.research).reduce(
      (n, l) =>
        n + value(Object.entries(l.consumed).map(([item, quantity]) => ({ item, quantity }))),
      0,
    ) +
    f.entities.reduce(
      (n, e) =>
        n +
        (e.building ? OPENING_CONTENT.items[e.building.buildingId].solidValue : 0) +
        (e.deposit?.quantity ?? 0) +
        value(e.pile ? [e.pile] : []) +
        inventory(e.machine?.input) +
        inventory(e.machine?.output) +
        value(e.transport?.units.map((u) => ({ item: u.item, quantity: 1 })) ?? []) +
        value(
          e.machine?.job && e.building!.buildingId !== 'extractor'
            ? e.machine.job.remaining > 0
              ? e.machine.job.inputs
              : e.machine.job.outputs
            : [],
        ),
      0,
    );

  const before = owned();
  f.tick(400);
  assert.equal(owned(), before);
  const intact = quantity(sink.machine!.input, 'plate');
  f.player.transform!.position = { ...sink.building!.position };
  assert(f.factory.command({ type: 'factory-dismantle', target: sink.id }).accepted);
  assert.equal(owned(), before);
  assert.equal(quantity(f.player.inventory!, 'mechanical-part'), 1);
  assert.equal(quantity(f.player.inventory!, 'plate'), intact);
  assert.deepEqual(f.resources.productionTotals, {});
  assert.deepEqual(f.resources.extractionTotals, {});
});

test('native capture/codec/Continue preserve partial transit and reject corrupt ownership/topology', () => {
  const f = fixture();
  const seed = new Simulation(f.definition, { contentVersion: OPENING_CONTENT.version });
  const start = seed.capture();
  seed.dispose();
  start.resources.research = f.resources.research;
  const p = start.entities.find((e) => e.id === 'player')!;
  assert(
    transact(
      p.inventory!,
      [],
      [
        { item: 'conveyor', quantity: 1 },
        { item: 'sorter', quantity: 1 },
      ],
      OPENING_CONTENT,
    ),
  );
  const sim = new Simulation(f.definition, { snapshot: start });
  try {
    assert(
      sim.step({ x: 0, z: 0, sprint: false }, [
        {
          type: 'factory-place',
          equipment: 'conveyor',
          cell: { column: 12, row: 10 },
          rotation: 0,
        },
      ]).commandResults[0].accepted,
    );
    assert(
      sim.step({ x: 0, z: 0, sprint: false }, [
        { type: 'factory-place', equipment: 'sorter', cell: { column: 12, row: 11 }, rotation: 0 },
      ]).commandResults[0].accepted,
    );
    const capture = sim.capture(),
      segments = capture.entities.filter((e) => e.transport);
    assert.equal(segments.length, 2);
    capture.resources.factory!.transport!.connections = [
      {
        id: 'material:3',
        from: segments[0].id,
        output: 'front',
        to: segments[1].id,
        input: 'back',
        cooldown: 4,
        lastItem: 'plate',
      },
    ];
    capture.resources.nextEntityId = 4;
    segments[0].transport!.units = [
      { item: 'plate', progress: 4, lane: 0 },
      { item: 'wire', progress: 2, lane: 0, entry: 'left' },
    ];
    segments[1].transport!.filters = ['plate', 'wire'];
    segments[1].transport!.units = Array.from({ length: 4 }, () => ({
      item: 'plate',
      progress: 5,
      lane: 0,
    }));
    capture.resources.factory!.transport!.cursors[segments[1].id] = 'material:3';

    const unwired = structuredClone(capture);
    unwired.resources.factory!.transport = { connections: [], cursors: {} };
    const restoredUnwired = new Simulation(f.definition, {
      snapshot: preparePlayerSave(savedCopy(unwired)),
    });
    try {
      const state = restoredUnwired.view.factory!.transport!;
      assert.equal(state.connections[0].from, segments[0].id);
      assert.equal(state.connections[0].to, segments[1].id);
      assert.deepEqual(
        state.segments[0].units,
        segments[0].transport!.units.map(({ progress, ...unit }) => ({
          ...unit,
          arrives: restoredUnwired.view.tick + transportTravelTicks('straight') - progress,
        })),
      );
    } finally {
      restoredUnwired.dispose();
    }

    const overflow = structuredClone(capture);
    const overflowSorter = overflow.entities.find((e) => e.id === segments[1].id)!.transport!;
    overflowSorter.filters = [ANY_TRANSPORT_FILTER, 'wire', ANY_TRANSPORT_FILTER];
    overflowSorter.units.push({ item: 'plate', progress: 2, lane: 2 });
    overflowSorter.lastAnyLane = 2;
    const restoredOverflow = new Simulation(f.definition, {
      snapshot: preparePlayerSave(savedCopy(overflow)),
    });
    try {
      const sorter = restoredOverflow.capture().entities.find((e) => e.id === segments[1].id)!;
      assert.deepEqual(sorter.transport, overflowSorter);
    } finally {
      restoredOverflow.dispose();
    }

    const prepared = preparePlayerSave(savedCopy(capture)),
      a = new Simulation(f.definition, { snapshot: prepared });
    let b: Simulation | undefined;
    try {
      for (let n = 0; n < 7; n++) a.step({ x: 0, z: 0, sprint: false });
      b = new Simulation(f.definition, { snapshot: preparePlayerSave(savedCopy(a.capture())) });
      for (let n = 0; n < 40; n++) {
        a.step({ x: 0, z: 0, sprint: false });
        b.step({ x: 0, z: 0, sprint: false });
      }
      assert.deepEqual(a.capture(), b.capture());
      for (const branch of [a, b])
        branch.step({ x: 0, z: 0, sprint: false }, [
          { type: 'transport-collect', target: segments[1].id },
        ]);
      for (let n = 0; n < 20; n++) {
        a.step({ x: 0, z: 0, sprint: false });
        b.step({ x: 0, z: 0, sprint: false });
      }
      assert.deepEqual(a.capture(), b.capture());
    } finally {
      a.dispose();
      b?.dispose();
    }
    for (const corrupt of [
      (s: SimulationSnapshot) => {
        s.entities.find((e) => e.transport)!.transport!.units[0].progress = 11;
      },
      (s: SimulationSnapshot) => {
        Object.assign(s.entities.find((e) => e.transport)!.transport!.units[0], {
          entry: 'back-2',
        });
      },
      (s: SimulationSnapshot) => {
        s.resources.factory!.transport!.connections[0].input = 'left';
      },
      (s: SimulationSnapshot) => {
        s.resources.factory!.transport!.connections.push({
          ...s.resources.factory!.transport!.connections[0],
          id: 'material:99',
        });
      },
      (s: SimulationSnapshot) => {
        s.entities.find((e) => e.building?.buildingId === 'sorter')!.transport!.filters = [
          'plate',
          'plate',
        ];
      },
      (s: SimulationSnapshot) => {
        s.entities.find((e) => e.building?.buildingId === 'sorter')!.transport!.lastAnyLane = 3;
      },
      (s: SimulationSnapshot) => {
        s.entities.find((e) => e.building?.buildingId === 'conveyor')!.transport!.lastAnyLane = 0;
      },
      (s: SimulationSnapshot) => {
        s.resources.factory!.transport!.cursors.noSuchTarget = 'missing';
      },
      (s: SimulationSnapshot) => {
        const belt = s.entities.find((e) => e.building?.buildingId === 'conveyor')!;
        belt.transport!.units = Array.from({ length: 5 }, () => ({
          item: 'plate',
          progress: 2,
          lane: 0,
        }));
      },
      (s: SimulationSnapshot) => {
        s.entities.find((e) => e.transport)!.transport!.units[0].item = 'missing-material';
      },
      (s: SimulationSnapshot) => {
        s.resources.factory!.transport!.connections[0].to = 'missing-destination';
      },
      (s: SimulationSnapshot) => {
        const belt = s.entities.find((e) => e.building?.buildingId === 'conveyor')!;
        belt.building!.cell.column = s.definition.grid.columns;
      },
      (s: SimulationSnapshot) => {
        const [a, b] = s.entities.filter((e) => e.transport);
        b.building!.cell = structuredClone(a.building!.cell);
        b.building!.position = structuredClone(a.building!.position);
        b.transform!.position = structuredClone(a.transform!.position);
      },
    ]) {
      const invalid = structuredClone(capture);
      corrupt(invalid);
      assert.throws(() => preparePlayerSave(savedCopy(invalid)));
    }
    assertSnapshot(prepared, OPENING_CONTENT);
  } finally {
    sim.dispose();
  }
});
