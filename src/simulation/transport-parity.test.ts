import assert from 'node:assert/strict';
import { test } from 'vitest';
import { randomSource, type Random } from '../../tests/support/parity';
import { ReferenceTransport } from '../../tests/support/reference-transport';
import { worldFixture } from '../../tests/support/world-fixture';
import { buildingCells, buildingPort } from '../content/machinery-spatial';
import { OPENING_RECIPES, OPENING_TECHNOLOGIES } from '../content/opening';
import { emptyTransport, matchesTransportFilter, transportTravelTicks } from '../content/transport';
import {
  isExtractor,
  isItemStorage,
  type MachineKind,
  type PlaceableKind,
} from '../contracts/factory';
import type { WorldResources } from '../contracts/simulation';
import {
  ANY_TRANSPORT_FILTER,
  type BeltView,
  type ConveyorTurn,
  type TransportCommand,
  type TransportFilters,
} from '../contracts/transport';
import type { QuarterTurn } from '../contracts/world';
import { makeBuilding } from './construction';
import { emptyInventory } from './domain/inventory';
import { newMachine, type FactoryContext } from './factory';
import { newOpening } from './opening';
import type { SimulationEntity } from './opening-context';
import { TransportSystem } from './transport';

/** More seeds make a longer local check; CI keeps the default. */
const SEEDS = Number(process.env['TRANSPORT_PARITY_SEEDS'] ?? 10);
const TICKS = 200;
const SIZE = 18;
const ITEMS = ['scrap', 'plate', 'wire', 'coal'];
const MACHINES: readonly MachineKind[] = [
  'extractor',
  'deep-extractor',
  'recycler',
  'item-storage',
  'item-storage',
  'depot-storage',
  'basic-fabricator',
  'medium-fabricator',
  'laboratory',
  'coal-generator',
];

const LINES: readonly (readonly [MachineKind, MachineKind])[] = [
  ['extractor', 'recycler'],
  ['extractor', 'recycler'],
  ['deep-extractor', 'recycler'],
  ['item-storage', 'item-storage'],
  ['depot-storage', 'item-storage'],
  ['recycler', 'item-storage'],
];

type Transport = Pick<TransportSystem, 'command' | 'detach' | 'step'> &
  Partial<Pick<TransportSystem, 'sync' | 'syncConnections'>>;

/** One factory with its own records, so both implementations can run the same script. */
function factory(
  create: (
    context: FactoryContext,
    delivered: (recycler: SimulationEntity, origin: string) => void,
  ) => Transport,
) {
  const definition = { ...worldFixture(), blockers: [], deposits: [] };
  const resources: WorldResources = {
    worldId: definition.id,
    playerId: 'player',
    tick: 0,
    stepSeconds: 0.05,
    nextEntityId: 1,
    research: Object.fromEntries(
      OPENING_TECHNOLOGIES.map((t) => [t.id, { unlocked: true, work: t.seconds, consumed: {} }]),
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
  const entities: SimulationEntity[] = [];
  const deliveries: string[] = [];
  const marked = new Set<string>();
  const context: FactoryContext = {
    player,
    definition,
    resources,
    machines: entities,
    piles: [],
    get: (id) => entities.find((e) => e.id === id),
    mark: (e) => {
      if (e.machine) marked.add(e.id);
    },
    allocateId: (prefix) => `${prefix}:${resources.nextEntityId++}`,
    add: () => undefined,
    remove: () => undefined,
    deposits: () => [],
  };
  const transport = create(context, (e, origin) => deliveries.push(`${e.id}<${origin}`));

  return {
    transport,
    entities,
    resources,
    add(kind: PlaceableKind, column: number, row: number, rotation: QuarterTurn, incline: boolean) {
      const id = context.allocateId('building');
      const flat = makeBuilding(definition, id, kind, { column, row }, rotation);
      const rise = 0.5;
      // The lower end meets a level neighbour, so inclined travel time is exercised too.
      const building = incline
        ? { ...flat, rise, position: { ...flat.position, y: flat.position.y + rise / 2 } }
        : flat;
      const entity: SimulationEntity = {
        id,
        kind: 'building',
        slot: entities.length + 1,
        generation: 0,
        dirty: 0,
        building,
        ...(kind === 'conveyor' || kind === 'sorter'
          ? { transport: emptyTransport() }
          : { machine: newMachine(kind as MachineKind, id, null) }),
      };
      entities.push(entity);
      return entity;
    },
    remove(id: string) {
      transport.detach(id);
      entities.splice(
        entities.findIndex((e) => e.id === id),
        1,
      );
    },
    command(command: TransportCommand) {
      const target = context.get(command.target)!;
      player.transform!.position = { ...target.building!.position };
      player.inventory = emptyInventory();
      return { ...transport.command(command), inventory: player.inventory };
    },
    state() {
      // The original keeps its records current. The flat arrays have to be written back first.
      transport.syncConnections?.();
      for (const entity of entities) transport.sync?.(entity);
      const state = {
        connections: resources.factory!.transport!.connections,
        segments: entities
          .flatMap((e) => (e.transport ? [{ id: e.id, ...e.transport }] : []))
          .sort((a, b) => (a.id < b.id ? -1 : 1)),
        cursors: { ...resources.factory!.transport!.cursors },
        nextEntityId: resources.nextEntityId,
        machines: entities.flatMap(({ id, machine }) =>
          machine ? [{ id, input: machine.input.slots, output: machine.output.slots }] : [],
        ),
        deliveries: [...deliveries].sort(),
        marked: [...marked].sort(),
      };
      deliveries.length = 0;
      marked.clear();
      return structuredClone(state);
    },
  };
}

type Factory = ReturnType<typeof factory>;
type Change = (target: Factory) => unknown;

function randomFilters(random: Random): TransportFilters {
  const free = [...ITEMS];

  const filter = () => {
    if (random.chance(0.5)) return ANY_TRANSPORT_FILTER;
    if (random.chance(0.25)) return null;
    return free.splice(random.below(free.length), 1)[0];
  };

  return random.chance(0.1) ? [filter(), filter()] : [filter(), filter(), filter()];
}

interface Site {
  readonly kind?: PlaceableKind;
  readonly column: number;
  readonly row: number;
  readonly rotation?: QuarterTurn;
}

function randomBuilding(random: Random, target: Factory, site?: Site): Change | undefined {
  const { column, row } = site ?? { column: random.below(SIZE), row: random.below(SIZE) };
  const kind =
    site?.kind ??
    (random.chance(0.66) ? 'conveyor' : random.chance(0.5) ? 'sorter' : random.pick(MACHINES));
  // Mostly one direction, so lines, side merges and sorter exits form often.
  const rotation = site?.rotation ?? ((random.chance(0.6) ? 0 : random.below(4)) as QuarterTurn);
  const used = new Set(
    target.entities.flatMap((e) =>
      buildingCells(e.building!).map((cell) => `${cell.column},${cell.row}`),
    ),
  );
  const cells = buildingCells({ buildingId: kind, cell: { column, row }, rotation });
  if (cells.some((cell) => used.has(`${cell.column},${cell.row}`))) return undefined;
  const incline = kind === 'conveyor' && random.chance(0.05);
  const turn: ConveyorTurn =
    kind !== 'conveyor' || incline || random.chance(0.85)
      ? 'straight'
      : random.pick(['left', 'right']);
  const filters = kind === 'sorter' ? randomFilters(random) : undefined;
  const recipe = random.pick(OPENING_RECIPES).id;
  return (side) => {
    const { transport, machine } = side.add(kind, column, row, rotation, incline);
    if (transport) Object.assign(transport, { turn, ...(filters ? { filters } : {}) });
    if (machine && kind.endsWith('fabricator')) machine.recipe = recipe;
  };
}

/** Where to stand a machine so that one of its ports occupies a cell. */
function machineAt(
  kind: MachineKind,
  port: 'front' | 'back',
  column: number,
  row: number,
  rotation: QuarterTurn,
): Site {
  const origin = makeBuilding(worldFixture(), 'origin', kind, { column: 0, row: 0 }, rotation);
  const { cell } = buildingPort(origin, port)!;
  return { kind, column: column - cell.column, row: row - cell.row, rotation };
}

/** A source, a run of belts and sorters, a consumer and usually a side feed, so material flows. */
function* productionLine(random: Random, column: number): Generator<Site> {
  const [from, to] = random.pick(LINES);
  const length = 4 + random.below(4);
  const start = 3;
  yield machineAt(from, 'front', column, start - 1, 0);
  for (let row = start; row < start + length; row++)
    yield { kind: random.chance(0.12) ? 'sorter' : 'conveyor', column, row, rotation: 0 };
  yield machineAt(to, 'back', column, start + length, 0);
  if (random.chance(0.2)) return;
  const row = start + 1 + random.below(length - 2);
  yield { kind: 'conveyor', column: column - 1, row, rotation: 1 };
  yield machineAt(from, 'front', column - 2, row, 1);
}

/** Everything that can change a running factory between ticks. */
function randomChange(random: Random, target: Factory): Change | undefined {
  const { id, transport } = random.pick(target.entities);

  const on = (side: Factory) => side.entities.find((e) => e.id === id)!;

  if (random.chance(0.06)) return (side) => side.remove(id);
  if (random.chance(0.08)) return randomBuilding(random, target);
  if (transport) {
    if (random.chance(0.3))
      return (side) => side.command({ type: 'transport-collect', target: id });
    const sorter = on(target).building!.buildingId === 'sorter';
    const command: TransportCommand = {
      type: 'transport-configure',
      target: id,
      turn: sorter ? 'straight' : random.pick(['straight', 'straight', 'left', 'right']),
      filters: sorter ? randomFilters(random) : [null, null, null],
    };
    return (side) => side.command(command);
  }
  if (random.chance(0.6)) return (side) => (on(side).machine!.enabled = !on(side).machine!.enabled);
  const recipe = random.pick(OPENING_RECIPES).id;
  return (side) => (on(side).machine!.recipe = recipe);
}

/** Stand in for production and players: fill some output slots and empty some inputs. */
function randomStock(random: Random, { building, machine, id }: SimulationEntity): Change {
  const extractor = isExtractor(building!.buildingId);

  const stock = (slots: number, filled: number) =>
    Array.from({ length: slots }, () =>
      random.chance(filled)
        ? {
            item: extractor ? 'scrap' : random.pick(ITEMS),
            quantity: 1 + random.below(random.chance(0.2) ? 50 : 3),
          }
        : null,
    );

  const storage = isItemStorage(building!.buildingId);
  const bag = !storage && random.chance(0.7) ? 'output' : 'input';
  const slots = stock(machine![bag].slots.length, bag === 'output' ? 0.6 : 0.15);
  return (side) => {
    side.entities.find((e) => e.id === id)!.machine![bag].slots = structuredClone(slots);
  };
}

function seedUnits(random: Random, target: Factory): Change[] {
  return target.entities.flatMap(({ id, building, transport }): Change[] => {
    if (!transport || random.chance(0.9)) return [];
    const sorter = building!.buildingId === 'sorter';
    const units = Array.from({ length: 1 + random.below(2) }, () => ({
      item: random.pick(ITEMS),
      progress: random.below(5),
      lane: sorter ? random.below(3) : 0,
    })).filter(
      (unit) => !sorter || matchesTransportFilter(transport.filters[unit.lane], unit.item),
    );
    return [
      (side) => (side.entities.find((e) => e.id === id)!.transport!.units = structuredClone(units)),
    ];
  });
}

function compareFactories(seed: number): Record<string, number> {
  const random = randomSource(seed);
  const network: { current?: TransportSystem } = {};
  const expected = factory((context, delivered) => new ReferenceTransport(context, delivered));
  const actual = factory(
    (context, delivered) => (network.current = new TransportSystem(context, delivered)),
  );
  const belts = new Map<string, BeltView>();
  const seen: Record<string, number> = { moves: 0, merges: 0, deliveries: 0, storage: 0 };

  const both = (change: Change | undefined, label: string) => {
    if (change) assert.deepEqual(change(actual), change(expected), label);
    // Changes edit stock, recipes and switches directly, which belts are normally told about.
    for (const { id, machine } of actual.entities) if (machine) network.current!.stockChanged(id);
  };

  const build = (site?: Site) => both(randomBuilding(random, expected, site), `seed ${seed} build`);

  for (const column of [6, 14]) for (const site of productionLine(random, column)) build(site);
  for (let n = 0; n < 70; n++) build();
  for (const change of seedUnits(random, expected)) both(change, `seed ${seed} units`);
  network.current!.invalidate();

  for (let tick = 0; tick < TICKS; tick++) {
    for (let n = random.chance(0.1) ? random.below(4) : 0; n > 0; n--) {
      const before = actual.entities.length;
      both(randomChange(random, expected), `seed ${seed} change before tick ${tick}`);
      if (actual.entities.length !== before) network.current!.invalidate();
    }
    for (const entity of expected.entities)
      if (entity.machine && random.chance(0.1))
        both(randomStock(random, entity), `seed ${seed} stock before tick ${tick}`);
    expected.transport.step();
    actual.transport.step();
    actual.resources.tick++;
    const changes = network.current!.changes(tick === 0);
    for (const id of changes.belts?.removed ?? []) belts.delete(id);
    for (const belt of changes.belts?.set ?? []) belts.set(belt.id, belt);
    const state = expected.state();
    assert.deepEqual(actual.state(), state, `seed ${seed} tick ${tick}`);

    // Belts that were not published again must still show their items where they are now.
    const shown = expected.entities.flatMap(({ id, building, transport }) => {
      if (!transport) return [];
      const { turn, status, units } = belts.get(id)!;
      const travel = transportTravelTicks(turn, 0.05, building!.rise);
      return units.map(({ arrives, ...unit }) => ({
        id,
        status,
        ...unit,
        progress: travel - Math.max(0, arrives - actual.resources.tick),
      }));
    });
    assert.deepEqual(
      shown,
      expected.entities.flatMap(({ id, transport }) =>
        (transport?.units ?? []).map((unit) => ({ id, status: transport!.status, ...unit })),
      ),
      `seed ${seed} tick ${tick} published belts`,
    );
    assert.equal(belts.size, state.segments.length);

    const kinds = new Map(expected.entities.map((e) => [e.id, e.building!.buildingId]));
    for (const segment of state.segments) seen[segment.status] = (seen[segment.status] ?? 0) + 1;
    for (const edge of state.connections) {
      if (edge.cooldown !== 10) continue;
      seen['moves']++;
      if (edge.input !== 'back' && kinds.get(edge.from) === 'conveyor') seen['merges']++;
      if (isItemStorage(kinds.get(edge.from)!)) seen['storage']++;
    }
    seen['deliveries'] += state.deliveries.length;
  }
  return seen;
}

test('flat-array belts match the original rules on random factories after every tick', () => {
  const totals: Record<string, number> = {};
  for (let seed = 1; seed <= SEEDS; seed++)
    for (const [name, count] of Object.entries(compareFactories(seed)))
      totals[name] = (totals[name] ?? 0) + count;
  // The comparison only means something if the scripts reach every kind of outcome.
  for (const name of [
    'moves',
    'merges',
    'storage',
    'deliveries',
    'idle',
    'moving',
    'blocked',
    'disconnected',
    'incompatible',
  ])
    assert(totals[name] > 0, `No ${name} in ${JSON.stringify(totals)}`);
  if (process.env['TRANSPORT_PARITY_SEEDS']) process.stderr.write(`${JSON.stringify(totals)}\n`);
}, 120_000);
