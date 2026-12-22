import assert from 'node:assert/strict';
import { test } from 'vitest';
import { ReferenceFactory } from '../../tests/support/reference-factory';
import { closeTo, randomSource, type Random } from '../../tests/support/parity';
import { worldFixture } from '../../tests/support/world-fixture';
import { buildingCells, buildingPort } from '../content/machinery-spatial';
import { REGIONAL_OPENING } from '../content/opening';
import { emptyTransport } from '../content/transport';
import type { FactoryCommand, MachineKind, PlaceableKind } from '../contracts/factory';
import type { ItemStack, WorldResources } from '../contracts/simulation';
import type { QuarterTurn } from '../contracts/world';
import { makeBuilding } from './construction';
import { advanceResearch } from './domain/research';
import { emptyInventory, quantity, transact } from './domain/inventory';
import { FactorySystem, newMachine, type FactoryContext } from './factory';
import { newOpening } from './opening';
import type { SimulationEntity } from './opening-context';

/** More seeds make a longer local check; CI keeps the default. */
const SEEDS = Number(process.env['MACHINE_PARITY_SEEDS'] ?? 8);
const TICKS = 500;
/** The last cell of the world. */
const LAKE = 48 * 40 - 1;
/** Watts too small to matter. */
const TRACE = 1e-3;
const { content, recipes } = REGIONAL_OPENING;
/** What a laboratory in this test consumes. */
const KIT = 'research-kit';
/** Quick enough that a script completes some of them. */
const technologies = REGIONAL_OPENING.technologies.map((t) => ({ ...t, seconds: t.seconds / 25 }));
const CATALOGUE = { ...REGIONAL_OPENING, technologies };
const RESEARCH = ['sorting-logistics', 'pollution-mitigation', 'coal-power', 'storage'];
const FABRICATORS: readonly MachineKind[] = [
  'basic-fabricator',
  'medium-fabricator',
  'coal-smelter',
  'smelter',
];
const KINDS: readonly MachineKind[] = [
  ...FABRICATORS,
  ...FABRICATORS,
  'recycler',
  'recycler',
  'extractor',
  'extractor',
  'laboratory',
  'air-scrubber',
  'item-storage',
  'item-storage',
  'solar-panel',
  'wind-turbine',
  'wind-turbine',
  'battery',
  'coal-generator',
];

const FEEDS: Partial<Record<MachineKind, string>> = {
  recycler: 'scrap',
  'coal-generator': 'coal',
  laboratory: KIT,
};

type System = Pick<FactorySystem, 'command' | 'step' | 'finishStep' | 'summary'> &
  Partial<Pick<FactorySystem, 'layoutChanged'>>;

/** One factory with its own records, so both implementations can run the same script. */
function factory(create: (context: FactoryContext) => System) {
  const definition = {
    ...worldFixture(),
    grid: { origin: { x: -10, z: -10 }, columns: 48, rows: 40, metresPerCell: 2 },
    terrain: Array.from({ length: 48 * 40 }, (_, cell) => (cell === LAKE ? 'water' : 'soil')),
    blockers: [],
    deposits: [],
  };
  const resources: WorldResources = {
    worldId: definition.id,
    playerId: 'player',
    tick: 0,
    stepSeconds: 0.05,
    nextEntityId: 1,
    research: Object.fromEntries(
      technologies.flatMap((t) =>
        RESEARCH.includes(t.id)
          ? []
          : [[t.id, { unlocked: true, work: t.seconds, consumed: {} }] as const],
      ),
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
    opening: newOpening(),
    transform: { position: { x: 0, y: 0, z: 0 }, facing: 0, moving: false, sprinting: false },
  };
  const deposits = (['scrap', 'coal', 'iron-ore', 'lithium-salt', 'silica'] as const).map(
    (kind, at): SimulationEntity => ({
      id: `deposit:${at}`,
      kind: 'deposit',
      slot: 1000 + at,
      generation: 0,
      dirty: 0,
      // The gated ones are open on poor land, and still sealed.
      deposit: { kind, quantity: 15, ...(kind === 'lithium-salt' ? { opened: true } : {}) },
      transform: { position: { x: at, y: 0, z: 0 }, facing: 0, moving: false, sprinting: false },
    }),
  );
  const entities: SimulationEntity[] = [];

  const get = (id: string) => [...entities, ...deposits].find((entity) => entity.id === id);

  const context: FactoryContext = {
    catalogue: CATALOGUE,
    player,
    definition,
    resources,
    machines: entities,
    piles: [],
    get,
    mark: () => undefined,
    allocateId: (prefix) => `${prefix}:${resources.nextEntityId++}`,
    add: (data) => entities.push({ ...data, slot: entities.length + 1, generation: 0, dirty: 0 }),
    remove: (id) =>
      entities.splice(
        entities.findIndex((entity) => entity.id === id),
        1,
      ),
    deposits: () => [],
  };
  const system = create(context);
  const queue = player.opening!.researchQueue;
  queue.push(...RESEARCH);

  let researched = 0;

  return {
    system,
    get researched() {
      return researched;
    },
    entities,
    deposits,
    resources,
    get,
    add(kind: PlaceableKind, column: number, row: number, site = 0) {
      const id = context.allocateId('building');
      const deposit = kind === 'extractor' ? deposits[site].id : null;
      const entity: SimulationEntity = {
        id,
        kind: 'building',
        slot: entities.length + 1,
        generation: 0,
        dirty: 0,
        building: makeBuilding(definition, id, kind, { column, row }, 0),
        ...(kind === 'conveyor'
          ? { transport: emptyTransport() }
          : { machine: newMachine(kind as MachineKind, id, deposit) }),
      };
      entities.push(entity);
      return entity;
    },
    command(command: FactoryCommand, bag: readonly ItemStack[]) {
      const id = 'target' in command ? command.target : 'from' in command ? command.from : null;
      if (id) player.transform!.position = { ...get(id)!.building!.position };
      if ('cell' in command)
        player.transform!.position = {
          ...makeBuilding(definition, 'at', 'pipe', command.cell, 0).position,
        };
      player.inventory = emptyInventory();
      transact(player.inventory, [], bag, content);
      return { ...system.command(command), inventory: player.inventory };
    },
    step() {
      const labs = system.step(0.05);
      if (advanceResearch(queue, resources.research, labs, 0.05, technologies, content))
        researched++;
      system.finishStep(0.05);
      resources.tick++;
      return labs.filter(({ rate }) => rate > TRACE).map(({ id, rate }) => ({ id, rate }));
    },
    /** Everything a save or the interface can see. */
    state() {
      const summary = system.summary(true);
      // A drained battery can keep a trace of charge on one side only, so ignore what it powers.
      const starved = new Set(
        entities.flatMap(({ id, machine }) =>
          machine?.requested && machine.allocated < TRACE ? [id] : [],
        ),
      );
      return {
        entities: entities.map((entity) =>
          starved.has(entity.id)
            ? { ...entity, machine: { ...entity.machine!, status: 'no-power' } }
            : entity,
        ),
        deposits,
        resources,
        summary: {
          ...summary,
          opening: undefined,
          // Counts land at full health, where rounding decides. The land itself is in resources.
          environment: { ...summary.environment, restored: undefined },
          alerts: summary.alerts!.filter(({ id }) => !starved.has(id)),
        },
        evidence: { ...summary.opening, extractor: undefined, recycler: undefined },
      };
    },
  };
}

type Factory = ReturnType<typeof factory>;

const MATERIALS = [...new Set(recipes.flatMap((r) => r.inputs.map((input) => input.item)))];

/** What a player, or a belt acting for one, might do to a running factory. */
function randomCommand(random: Random, side: Factory): FactoryCommand {
  const { id, building, machine } = random.pick(side.entities.filter((e) => e.machine));
  const kind = building!.buildingId as MachineKind;
  const cell = { column: random.below(48), row: random.below(40) };
  if (random.chance(0.05))
    return {
      type: 'factory-place',
      equipment: random.pick([...KINDS.filter((k) => k !== 'extractor'), 'conveyor', 'conveyor']),
      cell,
      rotation: random.below(4) as QuarterTurn,
    };
  if (random.chance(0.04)) {
    // A trace of power decides whether a machine counts as working, so never ask about one.
    const starved = machine!.requested > 0 && machine!.allocated < TRACE;
    return { type: 'factory-dismantle', target: id, confirmed: random.chance(0.8) || starved };
  }
  if (random.chance(0.1))
    return {
      type: 'factory-connect',
      from: id,
      to: random.pick(side.entities.filter((e) => e.machine)).id,
    };
  const { connections } = side.resources.factory!;
  if (connections.length && random.chance(0.06)) {
    const { id: connection } = random.pick(connections);
    return { type: 'factory-disconnect', connection };
  }
  if (random.chance(0.12))
    return {
      type: 'factory-configure',
      target: id,
      enabled: random.chance(0.8),
      recipe: FABRICATORS.includes(kind) ? random.pick(recipes).id : null,
    };
  if (random.chance(0.3)) return { type: 'factory-collect-output', target: id };
  const recipe = recipes.find((entry) => entry.id === machine!.recipe);
  const item =
    kind === 'recycler'
      ? 'scrap'
      : kind === 'coal-generator'
        ? 'coal'
        : recipe
          ? random.pick(recipe.inputs).item
          : random.pick(MATERIALS);
  return {
    type: 'factory-transfer',
    target: id,
    buffer: 'input',
    direction: random.chance(0.85) ? 'load' : 'unload',
    item,
    quantity: 1 + random.below(16),
  };
}

function compareFactories(seed: number): Record<string, number> {
  const random = randomSource(seed);
  const current: { system?: FactorySystem } = {};
  const expected = factory((context) => new ReferenceFactory(context));
  const actual = factory((context) => (current.system = new FactorySystem(context)));
  const sides = [actual, expected];
  const seen: Record<string, number> = {};

  const machines: string[] = [];

  const count = (name: string) => (seen[name] = (seen[name] ?? 0) + 1);

  // Columns of machines fed by the one above, wired in rows that differ in how much power they have.
  const nextRow = Array<number>(8).fill(0);
  for (let n = 0; n < 32; n++) {
    const kind = random.pick(KINDS);
    const column = (n % 8) * 5 + 2;
    const row = nextRow[n % 8];
    const shape = makeBuilding(worldFixture(), 'shape', kind, { column: 0, row: 0 }, 0);
    const intake = buildingPort(shape, 'back')!.cell;
    const exit = buildingPort(shape, 'front')!.cell;
    const depth = Math.max(...buildingCells(shape).map((cell) => cell.row)) + 1;
    const at = { column: column - intake.column, row };
    const site = random.below(5);
    const [id] = sides.map((side) => side.add(kind, at.column, at.row, site).id);
    machines.push(id);
    nextRow[n % 8] += depth + 2;
    if (n < 24)
      for (const side of sides)
        for (let step = 1; step <= 2; step++)
          side.add('conveyor', at.column + exit.column, row + exit.row + step);
    const recipe = random.pick(
      recipes.filter((entry) =>
        kind.endsWith('smelter') ? entry.inputs.some((i) => i.item === 'coal') : entry.handcraft,
      ),
    );
    const link = n % 8 && random.chance(0.85);
    const charge = random.below(4000);
    const stock = random.chance(0.7);
    const full = random.chance(0.15);
    const coal = random.chance(0.5) ? 200 : 20;
    for (const side of sides) {
      const machine = side.get(id)!.machine!;
      if (FABRICATORS.includes(kind)) {
        machine.recipe = recipe.id;
        if (stock)
          transact(
            machine.input,
            [],
            recipe.inputs.map((input) => ({ ...input, quantity: input.quantity * 3 })),
            content,
          );
      }
      if (kind === 'recycler')
        transact(machine.input, [], [{ item: 'scrap', quantity: 40 }], content);
      if (kind === 'laboratory') {
        transact(machine.input, [], [{ item: KIT, quantity: 5 }], content);
      }
      if (full)
        machine.output.slots = machine.output.slots.map(() => ({ item: 'wire', quantity: 1 }));
      if (kind === 'battery') machine.utility!.charge = charge;
      if (kind === 'coal-generator') {
        transact(machine.input, [], [{ item: 'coal', quantity: coal }], content);
        machine.utility!.water = [{ source: `lake:${LAKE}`, volume: 40, quality: 0.8 }];
      }
      if (link)
        side.resources.factory!.connections.push({
          id: `cable:${n}`,
          from: machines[n - 1],
          fromPort: 'power',
          to: id,
          toPort: 'power',
        });
    }
  }
  // Most machines hold something that the one below them can use, so belts keep starting work.
  for (let n = 0; n < 24; n++) {
    if (random.chance(0.3)) continue;
    const below = expected.get(machines[n + 8])!;
    const inputs = recipes.find((entry) => entry.id === below.machine!.recipe)?.inputs;
    const item = inputs
      ? random.pick(inputs).item
      : (FEEDS[below.building!.buildingId as MachineKind] ?? 'scrap');
    for (const side of sides) {
      const { building, machine } = side.get(machines[n])!;
      if (building!.buildingId === 'item-storage')
        transact(machine!.input, [], [{ item, quantity: 30 }], content);
      else machine!.output.slots = machine!.output.slots.map(() => ({ item, quantity: 5 }));
    }
  }
  // A machine without room for more makes its belt wait until the machine takes something.
  for (const id of machines) {
    if (random.chance(0.6)) continue;
    for (const side of sides) {
      const { input } = side.get(id)!.machine!;
      for (const { item } of input.slots.filter((slot) => slot !== null))
        while (transact(input, [], [{ item, quantity: 1 }], content));
    }
  }
  current.system!.layoutChanged();

  for (let tick = 0; tick < TICKS; tick++) {
    for (let n = random.chance(0.35) ? 1 + random.below(3) : 0; n > 0; n--) {
      const command = randomCommand(random, expected);
      const bag: ItemStack[] = [
        { item: 'power-connection', quantity: 1 },
        ...('equipment' in command ? [{ item: command.equipment, quantity: 1 }] : []),
        ...('item' in command ? [{ item: command.item, quantity: command.quantity }] : []),
      ];
      const label = `seed ${seed} ${command.type} before tick ${tick}`;
      const outcome = expected.command(command, bag);
      closeTo(actual.command(command, bag), outcome, label);
      if (outcome.accepted) count(command.type);
    }
    const label = `seed ${seed} tick ${tick}`;
    // Restoration reaches the sealed deposit.
    if (tick === TICKS / 2) for (const side of sides) side.deposits[4].deposit!.opened = true;
    closeTo(actual.step(), expected.step(), `${label} labs`);
    // Reading a record brings it up to date, so look only now and then or a stale one goes unseen.
    if (tick < TICKS - 1 && !random.chance(0.1)) continue;
    for (const entity of actual.entities) current.system!.sync(entity);
    current.system!.transport.syncConnections();
    closeTo(actual.state(), expected.state(), label);
    for (const edge of expected.resources.factory!.transport!.connections)
      if (edge.cooldown === 10) count('conveyed');
    for (const { machine } of expected.entities) {
      if (!machine) continue;
      count(machine.status);
      if (machine.utility?.phase === 'running') count('coal-power');
      if (machine.requested && machine.allocated && machine.allocated < machine.requested)
        count('shortage');
    }
  }
  seen['researched'] = expected.researched;
  return seen;
}

test(
  'sleeping machines and work clocks match the original rules on random factories',
  () => {
    const totals: Record<string, number> = {};
    for (let seed = 1; seed <= SEEDS; seed++)
      for (const [name, count] of Object.entries(compareFactories(seed)))
        totals[name] = (totals[name] ?? 0) + count;
    if (process.env['MACHINE_PARITY_SEEDS']) process.stderr.write(`${JSON.stringify(totals)}\n`);
    // The comparison only means something if the scripts reach every kind of outcome.
    for (const name of [
      'idle',
      'disabled',
      'working',
      'blocked',
      'missing-input',
      'no-power',
      'depleted',
      'restricted',
      'needs-restoration',
      'conveyed',
      'shortage',
      'coal-power',
      'researched',
      'factory-place',
      'factory-dismantle',
      'factory-connect',
      'factory-disconnect',
      'factory-configure',
      'factory-collect-output',
      'factory-transfer',
    ])
      assert(totals[name] > 0, `No ${name} in ${JSON.stringify(totals)}`);
  },
  Math.max(120_000, SEEDS * 1000),
);

test('a belt behind a full laboratory resumes once research uses a kit', () => {
  for (const create of [
    (context: FactoryContext) => new FactorySystem(context),
    (context: FactoryContext) => new ReferenceFactory(context),
  ]) {
    const side = factory(create);
    const battery = side.add('battery', 10, 0);
    battery.machine!.utility!.charge = 100_000;
    const storage = side.add('item-storage', 0, 0);
    transact(storage.machine!.input, [], [{ item: KIT, quantity: 2 }], content);
    const exit = buildingPort(storage.building!, 'front')!.cell;
    side.add('conveyor', exit.column, exit.row + 1);
    side.add('conveyor', exit.column, exit.row + 2);
    const shape = makeBuilding(worldFixture(), 'shape', 'laboratory', { column: 0, row: 0 }, 0);
    const intake = buildingPort(shape, 'back')!.cell;
    const lab = side.add('laboratory', exit.column - intake.column, exit.row + 3 - intake.row);
    const { input } = lab.machine!;
    while (transact(input, [], [{ item: KIT, quantity: 1 }], content));
    const full = quantity(input, KIT);
    side.system.layoutChanged?.();
    for (let tick = 0; tick < 200; tick++) side.step();
    assert.equal(quantity(input, KIT), full);
    assert.equal(quantity(storage.machine!.input, KIT), 0, 'Nothing is waiting on the belts');

    side.resources.factory!.connections.push({
      id: 'cable',
      from: battery.id,
      fromPort: 'power',
      to: lab.id,
      toPort: 'power',
    });
    side.system.layoutChanged?.();
    let delivered = 0;
    let before = full;
    for (let tick = 0; tick < 100; tick++) {
      side.step();
      const now = quantity(input, KIT);
      if (now > before) delivered++;
      before = now;
    }
    assert(delivered > 0, 'The waiting belt never delivered');
  }
});
