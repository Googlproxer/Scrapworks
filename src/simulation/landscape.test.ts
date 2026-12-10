import { expect, test } from 'vitest';
import { createSave, decodeSave } from '../persistence/save-codec';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { terrainHeight } from '../core/world-terrain';
import { environmentAddress, environmentAreas } from '../core/environment-grid';
import { LandscapeHealth } from './landscape-health';
import type { WorldDefinition } from '../contracts/world';
import { assertSameAuthoredMap, PreviousWorldSaveError } from '../core/authored-map';
import { worldFixture } from '../../tests/support/world-fixture';
import { validateFactoryPlacement } from './factory-placement';
import { buildingPort } from '../content/machinery-spatial';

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
    const save = createSave(sim.capture(), 'landscape', 'initial', '2026-12-10T00:00:00.000Z');
    expect(save.mapKey).toMatch(/^landscape-v2:[\da-f]{64}$/);
    const world = preparePlayerSave(decodeSave(JSON.parse(JSON.stringify(save))).world);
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
