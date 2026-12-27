import { expect, test } from 'vitest';
import { savedCopy, saveFixture } from '../../tests/support/save-fixture.ts';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { MAX_WADING_DEPTH, terrainHeight, terrainWaterAt } from '../core/world-terrain';
import { environmentAddress, environmentAreas } from '../core/environment-grid';
import { LandscapeHealth } from './landscape-health';
import { GREENHOUSES } from '../content/environment';
import type { PlaceableKind } from '../contracts/factory';
import type { ConveyorTurn } from '../contracts/transport';
import type { QuarterTurn, WorldDefinition } from '../contracts/world';
import { assertSameAuthoredMap, PreviousWorldSaveError } from '../core/authored-map';
import { worldFixture } from '../../tests/support/world-fixture';
import { validateFactoryPlacement, validateIndexedPlacement } from './factory-placement';
import { buildingPort, shorelinePosition } from '../content/machinery-spatial';
import { ConstructionIndex, landscapeShoreline, makeBuilding } from './construction';
import { automaticMaterialRoutes } from './transport-topology';

const shoreline: WorldDefinition = {
  version: 2,
  id: 'wading-fixture',
  grid: { origin: { x: 0, z: 0 }, columns: 10, rows: 6, metresPerCell: 2 },
  terrain: [],
  landscape: {
    elevationSpacing: 2,
    defaultElevation: 2,
    elevation: [
      {
        column: 0,
        row: 0,
        columns: 10,
        rows: 6,
        heights: Array.from({ length: 77 }, (_, index) =>
          Math.max(0, 2 - Math.max(0, (index % 11) * 2 - 4) * 0.14),
        ),
      },
    ],
    water: [
      {
        id: 'inlet',
        elevation: 2,
        terrainShore: true,
        runs: Array.from({ length: 6 }, (_, row) => ({ column: 2, row, length: 8 })),
      },
    ],
  },
  spawn: { x: 2.5, y: 2, z: 5.5 },
  deposits: [],
  blockers: [],
};

test('the player wades to the submerged depth contour and can walk back onto land after reloading', () => {
  const sim = new Simulation(shoreline);
  const intoWater = { x: 1, z: 0, sprint: true };
  const ontoLand = { x: -1, z: 0, sprint: false };
  try {
    for (let step = 0; step < 100; step++) sim.step(intoWater);
    const { x, z } = sim.view.player.position;
    const water = terrainWaterAt(shoreline, x, z);
    expect(water?.depth).toBeGreaterThan(0.3);
    expect(water?.depth).toBeLessThanOrEqual(MAX_WADING_DEPTH);
    expect(sim.view.player.position.y).toBeCloseTo(terrainHeight(shoreline, x, z), 1);
    const resumed = new Simulation(shoreline, { snapshot: preparePlayerSave(sim.capture()) });
    try {
      for (let step = 0; step < 60; step++) {
        sim.step(ontoLand);
        resumed.step(ontoLand);
      }
      const dry = resumed.view.player.position;
      expect(dry.x).toBeLessThan(4);
      expect(terrainWaterAt(shoreline, dry.x, dry.z)).toBeUndefined();
      expect(resumed.capture()).toEqual(sim.capture());
    } finally {
      resumed.dispose();
    }
  } finally {
    sim.dispose();
  }
});

test.each(['water-pump', 'water-return'] as const)(
  '%s can reach shallow water beyond a dry port',
  (kind) => {
    const view = {
      player: { position: shoreline.spawn, facing: 0, moving: false, sprinting: false },
      deposits: [],
      buildings: [],
    };
    const placement = validateFactoryPlacement(shoreline, view, kind, { column: 1, row: 7 }, 1);
    expect(placement.valid).toBe(true);
    const mouth = shorelinePosition(placement.building!)!;
    expect(terrainWaterAt(shoreline, mouth.x, mouth.z)).toBeUndefined();
    const connection = landscapeShoreline(shoreline, placement.building!)!;
    expect(connection.id).toBe('inlet');
    const { x, y, z } = connection.intake!;
    expect(terrainWaterAt(shoreline, x, z)?.depth).toBeLessThanOrEqual(MAX_WADING_DEPTH);
    expect(y).toBeGreaterThan(terrainHeight(shoreline, x, z));
    expect(y).toBeLessThan(2);
    expect(validateFactoryPlacement(shoreline, view, kind, { column: 4, row: 7 }, 1).valid).toBe(
      true,
    );
    expect(validateFactoryPlacement(shoreline, view, kind, { column: 0, row: 7 }, 1).reason).toBe(
      'shoreline',
    );
    expect(validateFactoryPlacement(shoreline, view, kind, { column: 7, row: 7 }, 1).reason).toBe(
      'terrain',
    );
  },
);

test('a small elevated world boots on authored ground and resumes a durable save exactly', () => {
  const definition: WorldDefinition = {
    version: 2,
    id: 'elevated-save-fixture',
    grid: { origin: { x: -6, z: -6 }, columns: 6, rows: 6, metresPerCell: 2 },
    terrain: [],
    landscape: {
      elevationSpacing: 2,
      defaultElevation: 4,
      elevation: [
        {
          column: 0,
          row: 0,
          columns: 6,
          rows: 6,
          heights: Array.from({ length: 49 }, (_, index) => 4 + (index % 7) / 10),
        },
      ],
      water: [],
    },
    spawn: { x: 1, y: 4.35, z: 1 },
    deposits: [],
    blockers: [],
  };
  expect(() => assertSameAuthoredMap(worldFixture(), definition)).toThrow(PreviousWorldSaveError);
  const sim = new Simulation(definition);
  const direction = { x: -1, z: 0, sprint: true };
  try {
    for (let step = 0; step < 24; step++) sim.step(direction);
    const current = sim.view.player.position;
    expect(current.x).toBeLessThan(0);
    expect(current.y).toBeCloseTo(terrainHeight(definition, current.x, current.z), 1);
    const captured = sim.capture();
    const save = saveFixture(captured);
    expect(save.mapKey).toMatch(/^landscape-v2:[\da-f]{64}$/);
    const world = preparePlayerSave(savedCopy(captured));
    const resumed = new Simulation(definition, { snapshot: world });
    try {
      for (let step = 0; step < 40; step++) {
        sim.step(direction);
        resumed.step(direction);
      }
      expect(resumed.capture()).toEqual(sim.capture());
    } finally {
      resumed.dispose();
    }
  } finally {
    sim.dispose();
  }
});

test('a sloped straight belt keeps its ports on the ramp and the same slope rejects a level sorter', () => {
  const definition: WorldDefinition = {
    version: 2,
    id: 'ramp-fixture',
    grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
    terrain: [],
    landscape: {
      elevationSpacing: 2,
      defaultElevation: 1,
      water: [],
      elevation: [
        {
          column: 0,
          row: 0,
          columns: 4,
          rows: 4,
          heights: Array.from({ length: 25 }, (_, i) => 1 + Math.floor(i / 5) * 0.5),
        },
      ],
    },
    spawn: { x: 1.5, y: 1.875, z: 3.5 },
    deposits: [],
    blockers: [],
  };
  const view = {
    player: { position: definition.spawn, facing: 0, moving: false, sprinting: false },
    deposits: [],
    buildings: [],
  };
  const cell = { column: 3, row: 3 };
  const belt = validateFactoryPlacement(definition, view, 'conveyor', cell, 0);
  expect(belt.valid).toBe(true);
  expect(belt.building?.rise).toBe(0.25);
  expect(
    buildingPort(belt.building!, 'front')!.position.y -
      buildingPort(belt.building!, 'back')!.position.y,
  ).toBeCloseTo(0.25);
  expect(validateFactoryPlacement(definition, view, 'sorter', cell, 0).reason).toBe('terrain');
});

test('a belt run with corners at both ends joins its machines on gently sloping ground', () => {
  const definition: WorldDefinition = {
    version: 2,
    id: 'gentle-slope-fixture',
    grid: { origin: { x: 0, z: 0 }, columns: 10, rows: 10, metresPerCell: 2 },
    terrain: [],
    landscape: {
      elevationSpacing: 2,
      defaultElevation: 0,
      water: [],
      elevation: [
        {
          column: 0,
          row: 0,
          columns: 10,
          rows: 10,
          heights: Array.from(
            { length: 121 },
            (_, i) => 60 + (i % 11) * 0.12 + Math.floor(i / 11) * 0.08,
          ),
        },
      ],
    },
    spawn: { x: 8.5, y: 60.9, z: 5.5 },
    deposits: [],
    blockers: [],
  };
  const player = { position: definition.spawn, facing: 0, moving: false, sprinting: false };
  const extractor = makeBuilding(definition, 'extractor', 'extractor', { column: 4, row: 4 }, 0);
  const index = new ConstructionIndex(definition, [extractor]);
  const turns = new Map<string, ConveyorTurn>();

  const place = (
    id: string,
    kind: PlaceableKind,
    column: number,
    row: number,
    exit: QuarterTurn,
  ) => {
    const site = validateIndexedPlacement(
      index,
      player,
      kind,
      { column, row },
      exit,
      () => false,
      20,
      (belt) => turns.get(belt) ?? 'straight',
    );
    expect(site.reason).toBeNull();
    const building = { ...site.building!, id };
    turns.set(id, site.turn!);
    index.add(building);
    return { id, building, transport: { turn: site.turn! } };
  };

  const recycler = place('recycler', 'recycler', 8, 8, 0);
  const belts = [
    place('belt-1', 'conveyor', 5, 7, 1),
    place('belt-2', 'conveyor', 6, 7, 1),
    place('belt-3', 'conveyor', 7, 7, 1),
    place('belt-4', 'conveyor', 8, 7, 1),
    place('belt-5', 'conveyor', 9, 7, 0),
  ];
  expect(belts.map(({ transport }) => transport.turn)).toEqual([
    'right',
    'straight',
    'straight',
    'straight',
    'left',
  ]);
  const routes = automaticMaterialRoutes([
    { id: 'extractor', building: extractor },
    recycler,
    ...belts,
  ]);
  expect(routes.map(({ from, to }) => `${from} to ${to}`).sort()).toEqual([
    'belt-1 to belt-2',
    'belt-2 to belt-3',
    'belt-3 to belt-4',
    'belt-4 to belt-5',
    'belt-5 to recycler',
    'extractor to belt-1',
  ]);
});

test('an epoch resumes from its saved visit cursor with the same health and timing', () => {
  const definition: WorldDefinition = {
    version: 2,
    id: 'epoch-fixture',
    grid: { origin: { x: -16, z: -16 }, columns: 16, rows: 16, metresPerCell: 2 },
    terrain: [],
    landscape: { elevationSpacing: 4, defaultElevation: 2, water: [], elevation: [] },
    spawn: { x: 1, y: 2, z: 1 },
    deposits: [],
    blockers: [],
  };
  const still = { x: 0, z: 0, sprint: false };
  const initial = new Simulation(definition);
  const snapshot = initial.capture();
  initial.dispose();
  snapshot.resources.environment!.epoch = {
    work: Array.from({ length: 160 }, (_, index) => ({
      id: `source-${index}`,
      position: definition.spawn,
      kind: 'greenhouse',
      positive: 250,
      negative: 0,
    })),
    returns: {},
    visits: 0,
  };
  const continuous = new Simulation(definition, { snapshot });
  try {
    continuous.step(still);
    const partial = continuous.capture();
    expect(partial.resources.environment?.epoch?.visits).toBe(2048);
    const resumed = new Simulation(definition, { snapshot: preparePlayerSave(partial) });
    try {
      for (let step = 0; step < 100; step++) {
        continuous.step(still);
        resumed.step(still);
      }
      expect(resumed.capture()).toEqual(continuous.capture());
      expect(resumed.view.factory?.environment?.average).toBeGreaterThan(0);
    } finally {
      resumed.dispose();
    }
  } finally {
    continuous.dispose();
  }
});

test('bounded local work has the same sparse outcome on larger maps and leaves water separate', () => {
  const origin = { x: -96, z: -64 };
  const water = { id: 'shore', elevation: 1, runs: [{ column: 33, row: 10, length: 1 }] };

  const definition = (width: number): WorldDefinition => ({
    version: 2,
    id: 'landscape-test',
    grid: { origin, columns: width, rows: width, metresPerCell: 2 },
    terrain: [],
    landscape: { elevationSpacing: 2, defaultElevation: 0, elevation: [], water: [water] },
    spawn: { x: -40, y: 0, z: -44 },
    deposits: [],
    blockers: [],
  });

  const base = definition(128),
    large = definition(1024);

  const make = (world: WorldDefinition) =>
    new LandscapeHealth(world, {}, [
      {
        id: 'shore',
        cells: [10 * world.grid.columns + 33],
        volume: 1000,
        extracted: 0,
        consumed: 0,
        returned: 0,
        refilled: 0,
        transferredIn: 0,
        transferredOut: 0,
      },
    ]);

  const smallHealth = make(base),
    largeHealth = make(large);
  expect([...environmentAreas(base, { column: 16, row: 5 })]).toEqual([
    [undefined, 12],
    ['shore', 4],
  ]);
  const work = [
    {
      id: 'greenhouse',
      kind: 'greenhouse',
      position: { x: -34, y: 0, z: -42 },
      positive: 1e6,
      negative: 0,
    },
  ];

  const visits = (epoch: Generator<void, void>) => {
    let count = 0;
    while (!epoch.next().done) count++;
    return count;
  };

  expect(visits(largeHealth.plan(work, {}))).toBe(visits(smallHealth.plan(work, {})));
  const local = smallHealth.publication(true, false).chunks;
  expect(largeHealth.publication(true, false).chunks).toEqual(local);
  expect(Object.keys(local)).toHaveLength(2);
  const shoreline = environmentAddress({ column: 16, row: 5 }, 'shore');
  expect(local[shoreline.chunk]?.[shoreline.slot]).toBeUndefined();
  expect(smallHealth.quality('shore')).toBe(0);
  expect(visits(smallHealth.plan([], { shore: 400 }))).toBeGreaterThan(0);
  expect(smallHealth.quality('shore')).toBe(100);
});

test.each([
  ['greenhouse', 16],
  ['heated-greenhouse', 24],
  ['glasshouse', 36],
] as const)('a supplied %s restores %i m of open land in under five minutes', (kind, reach) => {
  const world: WorldDefinition = {
    version: 2,
    id: 'open-land',
    grid: { origin: { x: -100, z: -100 }, columns: 100, rows: 100, metresPerCell: 2 },
    terrain: [],
    landscape: { elevationSpacing: 2, defaultElevation: 6, elevation: [], water: [] },
    spawn: { x: 0, y: 6, z: 0 },
    deposits: [],
    blockers: [],
  };
  const position = { x: 1, y: 6, z: 1 };
  const health = new LandscapeHealth(world, {}, []);
  const work = {
    id: kind,
    kind,
    position,
    positive: GREENHOUSES[kind].influence * 4,
    negative: 0,
  };

  let seconds = 0;
  while (seconds < 600 && health.landHealthAround(position, reach) < 100 - 1e-6) {
    seconds++;
    Array.from(health.plan([work], {}, seconds % 10 === 0));
  }

  expect(health.landHealthAround(position, reach)).toBeCloseTo(100, 5);
  expect(seconds).toBeGreaterThan(240);
  expect(seconds).toBeLessThan(300);
  expect(health.landHealthAround({ ...position, x: position.x + reach + 14 }, 4)).toBe(0);
});
