import assert from 'node:assert/strict';
import { test } from 'vitest';
import { factoryFixture, TRACE, type FactoryFixture } from '../../tests/support/factory-fixture';
import { closeTo, randomSource, type Random } from '../../tests/support/parity';
import { FollowedFactory } from '../../tests/support/followed-factory';
import { PublishedFactory } from '../../tests/support/published-factory';
import { ReferenceFactory } from '../../tests/support/reference-factory';
import { isGreenhouse } from '../content/environment';
import { buildingCells } from '../content/machinery-spatial';
import { REGIONAL_OPENING } from '../content/opening';
import type { FluidCommand } from '../contracts/environment';
import type { FactoryCommand, MachineKind } from '../contracts/factory';
import type { ItemStack } from '../contracts/simulation';
import type { GridCell, QuarterTurn, WorldDefinition } from '../contracts/world';
import { makeBuilding, shorelineCell } from './construction';
import { transact } from './domain/inventory';
import { FactorySystem, newMachine } from './factory';
import type { SimulationEntity } from './opening-context';
import { waterVolume } from './water';
import { WaterNetwork } from './water-network';

/** More seeds make a longer local check; CI keeps the default. */
const SEEDS = Number(process.env['WATER_PARITY_SEEDS'] ?? 5);
const TICKS = 240;
const { content } = REGIONAL_OPENING;
const TILES = 14;
const METRES = 2;
/** Build cells along each side. */
const SIZE = TILES * METRES;
const LAKES = [0, 6, 7, 13];
const TURNS = ['straight', 'left', 'right'] as const;
const KINDS: readonly MachineKind[] = [
  'pipe',
  'pipe',
  'pipe-junction',
  'pipe-junction',
  'water-tank',
  'water-treatment',
  'water-treatment',
  'greenhouse',
  'heated-greenhouse',
  'glasshouse',
  'coal-generator',
  'water-return',
];

const world: WorldDefinition = {
  version: 1,
  id: 'water-world',
  grid: { origin: { x: 0, z: 0 }, columns: TILES, rows: TILES, metresPerCell: METRES },
  terrain: Array.from({ length: TILES * TILES }, (_, tile) =>
    LAKES.includes(tile % TILES) ? 'water' : 'soil',
  ),
  spawn: { x: 5, y: 0, z: 5 },
  deposits: [],
  blockers: [],
};
/** The same shape with the terrain, health and pollution rules of the shipped maps. */
const landscape: WorldDefinition = {
  ...world,
  version: 2,
  terrain: [],
  landscape: {
    elevationSpacing: 2,
    defaultElevation: 0,
    elevation: [],
    water: [
      { id: 'west', elevation: 0, column: 0, length: 1 },
      { id: 'middle', elevation: 0, column: 6, length: 2 },
      { id: 'east', elevation: 0, column: 13, length: 1 },
    ].map(({ id, elevation, column, length }) => ({
      id,
      elevation,
      runs: Array.from({ length: TILES }, (_, row) => ({ column, row, length })),
    })),
  },
};

/** Fill the map with pumps, runs of pipe and whatever else fits, so ports often meet. */
function build(random: Random, sides: readonly FactoryFixture[]): void {
  const taken = new Set<string>();

  const key = ({ column, row }: GridCell) => `${column}:${row}`;

  const place = (
    kind: MachineKind,
    cell: GridCell,
    rotation: QuarterTurn,
    turn: (typeof TURNS)[number] = 'straight',
  ): boolean => {
    const shape = makeBuilding(world, 'shape', kind, cell, rotation);
    const cells = buildingCells(shape);
    if (
      cells.some(
        (at) =>
          at.column < 0 || at.row < 0 || at.column >= SIZE || at.row >= SIZE || taken.has(key(at)),
      )
    )
      return false;
    if (kind === 'water-pump' || kind === 'water-return') {
      const shore = shorelineCell(world, shape);
      if (shore === null || world.terrain[shore] !== 'water') return false;
    }
    for (const at of cells) taken.add(key(at));
    const pipeTurn = kind === 'pipe' ? { turn } : {};
    const volume = random.chance(0.4) ? random.below(6) : 0;
    const lake = random.below(3);
    const quality = random.pick([0, 40, 100]);
    const charge = random.below(3000);
    for (const side of sides) {
      const { machine } = side.add(kind, cell.column, cell.row, { rotation, ...pipeTurn });
      const data = machine!.utility;
      if (!data) continue;
      if (volume) data.water.push({ source: lakeId(side, lake), volume, quality });
      if (kind === 'battery') data.charge = charge;
      if (kind === 'coal-generator')
        transact(machine!.input, [], [{ item: 'coal', quantity: 60 }], content);
    }
    return true;
  };

  const somewhere = (): GridCell => ({ column: random.below(SIZE), row: random.below(SIZE) });

  for (const kind of ['water-pump', 'water-return'] as const)
    for (let n = 0, placed = 0; n < 400 && placed < 5; n++)
      if (place(kind, somewhere(), random.below(4) as QuarterTurn)) placed++;
  for (let n = 0; n < 40; n++) {
    const start = somewhere();
    const rotation = random.below(4) as QuarterTurn;
    const step = [
      { column: 0, row: 1 },
      { column: 1, row: 0 },
    ][rotation % 2];
    for (let at = 0, length = 2 + random.below(8); at < length; at++)
      place(
        'pipe',
        { column: start.column + step.column * at, row: start.row + step.row * at },
        rotation,
        at === length - 1 ? random.pick(TURNS) : 'straight',
      );
  }
  for (let n = 0; n < 500; n++)
    place(random.pick(KINDS), somewhere(), random.below(4) as QuarterTurn, random.pick(TURNS));

  // Give most powered machines a source, sometimes shared and too small.
  const [{ entities }] = sides;
  const powered = entities.filter(({ building }) =>
    [
      'water-pump',
      'water-treatment',
      'greenhouse',
      'heated-greenhouse',
      'glasshouse',
      'coal-generator',
    ].includes(building!.buildingId),
  );
  let source: string | undefined;
  for (const { id } of powered) {
    if (!source || random.chance(0.6)) {
      const kind = random.pick([
        'wind-turbine',
        'wind-turbine',
        'wind-turbine',
        'battery',
      ] as const);
      source = entities.at(-1)!.id;
      for (let n = 0; n < 50 && !place(kind, somewhere(), 0); n++);
      if (entities.at(-1)!.id === source) break;
      source = entities.at(-1)!.id;
    }
    if (random.chance(0.1)) continue;
    for (const side of sides)
      side.resources.factory!.connections.push({
        id: `cable:${id}`,
        from: source,
        fromPort: 'power',
        to: id,
        toPort: 'power',
      });
  }
}

const lakeId = ({ definition }: FactoryFixture, lake: number) =>
  definition.landscape ? definition.landscape.water[lake].id : `lake:${[0, 6, 13][lake]}`;

function randomCommand(random: Random, side: FactoryFixture): FactoryCommand | FluidCommand {
  const target = random.pick(side.entities);
  const { id } = target;
  const { connections } = side.resources.environment!;
  const junctions = side.entities.filter((e) => e.building!.buildingId === 'pipe-junction');
  if (junctions.length && random.chance(0.35))
    return {
      type: 'fluid-overflow',
      target: random.pick(junctions).id,
      direction: random.pick(['north', 'east', 'south', 'west', null] as const),
    };
  if (random.chance(0.15)) return { type: 'factory-dismantle', target: id, confirmed: true };
  if (random.chance(0.35))
    return {
      type: 'factory-place',
      equipment: random.pick([...KINDS, 'water-pump', 'conveyor'] as const),
      cell: { column: random.below(SIZE), row: random.below(SIZE) },
      rotation: random.below(4) as QuarterTurn,
    };
  // Switch something that holds water, so that its neighbours notice.
  const wet = side.entities.filter(
    ({ id, machine }) =>
      !!machine?.utility &&
      (!machine.enabled || machine.utility.water.length > 0) &&
      connections.some(({ from, to }) => from === id || to === id),
  );
  const { id: switched, machine } = random.pick(wet.length ? wet : side.entities);
  return {
    type: 'factory-configure',
    target: switched,
    enabled: machine ? !machine.enabled : true,
    recipe: null,
  };
}

const waters = ({ entities }: FactoryFixture) =>
  entities.map(({ machine }) => [machine?.utility?.water, machine?.utility?.clean]);

/**
 * Water that sloshes between a junction and its neighbours multiplies a rounding difference every
 * tick, under the original rules too. So start again from equal water well before that shows.
 */
function drifted(actual: FactoryFixture, expected: FactoryFixture): boolean {
  try {
    closeTo(waters(actual), waters(expected), '', 1e-9);
    return false;
  } catch {
    return true;
  }
}

function copyWater(from: FactoryFixture, to: FactoryFixture): void {
  from.entities.forEach(({ machine }, at) => {
    if (machine?.utility) to.entities[at].machine!.utility = structuredClone(machine.utility);
  });
  from.resources.environment!.sources.forEach((source, at) =>
    Object.assign(to.resources.environment!.sources[at], structuredClone(source)),
  );
}

function compareWater(seed: number): Record<string, number> {
  const random = randomSource(seed);
  const current: { system?: FactorySystem } = {};
  const definition = seed % 2 ? world : landscape;
  const expected = factoryFixture(definition, (context) => new ReferenceFactory(context));
  const actual = factoryFixture(
    definition,
    (context) => (current.system = new FactorySystem(context)),
  );
  const sides = [actual, expected];
  const seen: Record<string, number> = {};

  const count = (name: string) => (seen[name] = (seen[name] ?? 0) + 1);

  build(random, sides);
  const health = LAKES.map(() => random.pick([0, 50, 100]));
  for (const side of sides) {
    side.start();
    if (side.definition.landscape) continue;
    const { environment } = side.resources;
    environment!.health = environment!.health.map((_, tile) =>
      LAKES.includes(tile % TILES) ? health[LAKES.indexOf(tile % TILES)] : 20,
    );
  }

  const published = new PublishedFactory();
  const followed = new FollowedFactory();
  for (let tick = 0; tick < TICKS; tick++) {
    for (let n = random.chance(0.12) ? 1 + random.below(3) : 0; n > 0; n--) {
      const command = randomCommand(random, expected);
      const bag: ItemStack[] =
        'equipment' in command ? [{ item: command.equipment, quantity: 1 }] : [];
      const outcome = expected.command(command, bag);
      closeTo(
        actual.command(command, bag),
        outcome,
        `seed ${seed} ${command.type} before tick ${tick}`,
      );
      if (outcome.accepted) count(command.type);
    }
    actual.step();
    expected.step();
    published.check(current.system!, `seed ${seed} tick ${tick}`);
    if (random.chance(0.5)) followed.follow(current.system!);
    if (random.chance(0.1)) followed.check(current.system!, actual, `seed ${seed} tick ${tick}`);
    // Reading a record brings it up to date, so look only now and then or a stale one goes unseen.
    if (tick < TICKS - 1 && !random.chance(0.1)) continue;
    for (const entity of actual.entities) current.system!.sync(entity);
    current.system!.transport.syncConnections();
    closeTo(actual.state(), expected.state(), `seed ${seed} tick ${tick}`);
    if (drifted(actual, expected)) {
      current.system!.release();
      copyWater(expected, actual);
      count('copied');
    }
    for (const { building, machine } of expected.entities)
      if (machine?.requested) {
        // Every tier of greenhouse uses water in the same way, so any of them will do.
        const kind = isGreenhouse(building!.buildingId) ? 'greenhouse' : building!.buildingId;
        count(`${kind}:${machine.status}`);
      }
  }
  for (const source of expected.resources.environment!.sources) {
    if (source.consumed > TRACE) count('consumed');
    if (source.returned > TRACE) count('returned');
    if (source.transferredIn > TRACE) count('transferred');
  }
  return seen;
}

test(
  'pipe runs and resting basins match the original water rules on random plumbing',
  () => {
    const totals: Record<string, number> = {};
    for (let seed = 1; seed <= SEEDS; seed++)
      for (const [name, count] of Object.entries(compareWater(seed)))
        totals[name] = (totals[name] ?? 0) + count;
    if (process.env['WATER_PARITY_SEEDS']) process.stderr.write(`${JSON.stringify(totals)}\n`);
    // The comparison only means something if the scripts reach every kind of outcome.
    for (const name of [
      'fluid-overflow',
      'factory-place',
      'factory-dismantle',
      'factory-configure',
      'water-pump:working',
      'water-pump:no-power',
      'water-treatment:working',
      'greenhouse:working',
      'consumed',
      'returned',
      'transferred',
    ])
      assert(totals[name] > 0, `No ${name} in ${JSON.stringify(totals)}`);
  },
  Math.max(120_000, SEEDS * 1500),
);

test('writing the water back and starting again changes nothing, so a reloaded save plays on exactly', () => {
  for (const seed of [1, 2, 3, 4]) {
    const random = randomSource(seed);
    const definition = seed % 2 ? world : landscape;
    const systems: FactorySystem[] = [];

    const create = () =>
      factoryFixture(definition, (context) => {
        const system = new FactorySystem(context);
        systems.push(system);
        return system;
      });

    const sides = [create(), create()];
    build(random, sides);
    for (const side of sides) side.start();
    for (let tick = 0; tick < 150; tick++) {
      if (tick % 7 === 0) systems[0].release();
      if (random.chance(0.05)) {
        const command = randomCommand(random, sides[0]);
        for (const side of sides) side.command(command, []);
      }
      for (const side of sides) side.step();
    }
    for (const system of systems) system.release();
    assert.deepEqual(sides[0].entities, sides[1].entities);
    assert.deepEqual(sides[0].resources, sides[1].resources);
  }
});

test('a line turns away from its feed as soon as the feed holds water', () => {
  const build = () => {
    const entities = (['water-pump', 'water-tank', 'pipe', 'water-tank'] as const).map(
      (kind, slot): SimulationEntity => ({
        id: `building:${slot}`,
        kind: 'building',
        slot,
        generation: 0,
        dirty: 0,
        building: makeBuilding(world, `building:${slot}`, kind, { column: 5, row: 5 + slot }, 0),
        machine: newMachine(kind, `building:${slot}`, null),
      }),
    );
    const [pump, near, , far] = entities.map(({ machine }) => machine!.utility!);
    // More water on the far side, so an unfed line runs back toward the pump.
    near.water.push({ source: 'lake', volume: 20, quality: 100 });
    far.water.push({ source: 'lake', volume: 60, quality: 100 });

    const network = () =>
      new WaterNetwork(
        entities,
        [
          { id: 'a', from: 'building:0', output: 'back', to: 'building:1', input: 'back' },
          {
            id: 'b',
            from: 'building:1',
            output: 'front',
            to: 'building:2',
            input: 'back',
            bidirectional: true,
          },
          {
            id: 'c',
            from: 'building:2',
            output: 'front',
            to: 'building:3',
            input: 'back',
            bidirectional: true,
          },
        ],
        () => false,
      );

    return { pump, near, far, network };
  };

  const lasting = build();
  const fresh = build();
  const network = lasting.network();

  const volumes = ({ near, far }: typeof lasting) =>
    [near, far].map(({ water }) => waterVolume(water));

  let fed = volumes(lasting)[1];
  for (let tick = 0; tick < 60; tick++) {
    if (tick === 30) {
      fed = volumes(lasting)[1];
      assert(fed < 60, 'The unfed line should run back');
      for (const { pump } of [lasting, fresh])
        pump.water.push({ source: 'lake', volume: 12, quality: 100 });
    }
    network.flow(0.05);
    const again = fresh.network();
    again.flow(0.05);
    again.release();
    assert.deepEqual(volumes(lasting), volumes(fresh));
  }
  assert(volumes(lasting)[1] > fed, 'The fed line should run away from the pump');
});
