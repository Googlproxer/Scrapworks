import { expect, test } from 'vitest';
import type { AuthoredWater, WorldDefinition } from '../contracts/world';
import type { EnvironmentalWork, LandscapeHealthChunks } from '../contracts/environment';
import { landSample } from '../core/land-ecology';
import { environmentAddress } from '../core/environment-grid';
import { terrainHeight, terrainWaterAt } from '../core/world-terrain';
import { savedCopy } from '../../tests/support/save-fixture.ts';
import { Simulation } from './ecs-runtime';
import { REVISED_OPENING } from '../content/opening';
import { LandscapeHealth } from './landscape-health';
import { preparePlayerSave } from './player-save';
import { lakeSources } from './water';

const world = (height = 6, water: AuthoredWater[] = []): WorldDefinition => ({
  version: 2,
  id: 'ecology',
  grid: { origin: { x: -64, z: -4 }, columns: 35, rows: 5, metresPerCell: 2 },
  landscape: { defaultElevation: height, elevation: [], elevationSpacing: 2, water },
  terrain: [],
  spawn: { x: 2, y: height, z: 2 },
  deposits: [],
  blockers: [],
});

const target = { column: 16, row: 1 };

const work = (positive: number, negative = 0): EnvironmentalWork => ({
  kind: negative ? 'coal-generator' : 'greenhouse',
  id: 'test',
  position: world().spawn,
  positive,
  negative,
});

function setup(definition = world(), chunks: LandscapeHealthChunks = { '0,0': { '31': 80 } }) {
  const state = new LandscapeHealth(definition, chunks, lakeSources(definition));

  function pulse(
    influences: EnvironmentalWork[] = [],
    returns: Record<string, number> = {},
    recovery = true,
  ) {
    return [...state.plan(influences, returns, recovery)].length;
  }

  function value(column = 16, row = 1) {
    const { chunk, slot } = environmentAddress({ column, row });
    return chunks[chunk]?.[slot] ?? 0;
  }

  return { pulse, value, state, local: () => state.recovery.local(definition.spawn) };
}

test('only donors at 80% cross a shared land edge, including across chunks, with no stacking or chain', () => {
  const below = setup(world(), { '0,0': { '31': 79.999999 } });
  expect(below.pulse()).toBe(0);
  const { pulse, value, local, state } = setup(world(), {
    '0,0': { '31': 80 },
    '1,0': { '0': 82 },
  });
  expect(local()).toMatchObject({ habitat: 'valley', status: 'recovering', pointsPerMinute: 6 });
  pulse();
  expect(value()).toBe(1);
  expect(value(17)).toBe(0);
  expect(value(16, 2)).toBe(0);
  for (let i = 1; i < 60; i++) pulse();
  expect(value()).toBe(60);
  expect(local()).toMatchObject({ status: 'ceiling' });
  expect(value(17)).toBe(0);
  expect(state.recovery.active).toBe(false);
  expect(pulse()).toBe(0);
  expect(state.publication(true, false).restoredArea).toBe(0);
});

test('highlands take twice as long, partial edge land keeps its true area and industrial work wins', () => {
  const definition = world();
  // Ground that climbs towards the east, too steeply for a valley.
  const heights = Array.from({ length: 4 * 6 }, (_, i) => 6 + (i % 4) * 2);
  const elevation = [{ column: 1, row: 0, columns: 3, rows: 5, heights }];
  const slow = setup({ ...definition, landscape: { ...definition.landscape!, elevation } });
  expect(slow.local()).toMatchObject({ habitat: 'highland', pointsPerMinute: 3 });
  for (let i = 0; i < 120; i++) slow.pulse();
  expect(slow.value()).toBe(60);
  const { pulse, value, state, local } = setup(world(), {
    '0,0': { '31': 80 },
    '1,0': { '16': 59.9 },
  });
  pulse([work(16)]);
  expect(value()).toBe(60.9);
  expect(local()).toMatchObject({ status: 'industrial' });
  pulse([work(16 * 20)]);
  expect(value(17)).toBe(0);
  expect(local()).toMatchObject({ status: 'seeding' });
  state.detach('test');
  pulse();
  expect(value(17)).toBe(1);
  expect(value()).toBe(80.9);
  expect(landSample(world(), { column: 17, row: 2 })?.area).toBe(4);
});

test('an emission anywhere in the interval suppresses growth, including a fully cancelled hit', () => {
  const { pulse, value, local } = setup(world(), { '0,0': { '31': 100 } });
  pulse([work(0, 4)], {}, false);
  expect(local()).toMatchObject({ status: 'polluted', pointsPerMinute: 0 });
  pulse();
  expect(value()).toBe(0);
  pulse([work(0, 4), work(1)]);
  expect(value()).toBeGreaterThan(0);
  expect(value()).toBeLessThan(0.1);
  const previous = value();
  pulse();
  expect(value()).toBeCloseTo(previous + 1);
  pulse([work(0, 1e5)]);
  expect(local()).toMatchObject({ status: 'waiting' });
  pulse();
  expect(value()).toBe(0);
});

test('the shoreline uses shared edge lengths, phase-start quality and independent land and water slots', () => {
  const definition = world(6, [
    { id: 'a', elevation: 6, runs: [{ column: 33, row: 2, length: 1 }] },
    { id: 'b', elevation: 6, runs: [{ column: 32, row: 1, length: 1 }] },
  ]);
  const land = landSample(definition, target)!;
  expect(land.area).toBe(12);
  expect(land.banks).toEqual(
    new Map([
      ['a', 4],
      ['b', 2],
    ]),
  );
  const { pulse, value, local, state } = setup(definition);
  expect(local()).toMatchObject({ habitat: 'shoreline', pointsPerMinute: 3 });
  pulse([], { a: 400 });
  expect(value()).toBe(0.5);
  expect(local()).toMatchObject({ pointsPerMinute: expect.closeTo(7) });
  pulse([], { b: 400 });
  expect(value()).toBeCloseTo(0.5 + 7 / 6);
  expect(local()).toMatchObject({ pointsPerMinute: 9 });
  pulse();
  expect(value()).toBeCloseTo(2 + 7 / 6);
  expect(state.quality('a')).toBe(100);
  expect(state.recovery.local({ x: 3, y: 6, z: 1 })).toEqual({
    habitat: 'water',
    source: 'a',
    quality: 100,
  });
});

test('a dry bank inside a water-only sample has no land reading and only submerged ground reports wading', () => {
  const shore = world(6, [
    {
      id: 'lake',
      elevation: 6,
      terrainShore: true,
      runs: Array.from({ length: 4 }, (_, row) => ({ column: 2, row, length: 2 })),
    },
  ]);
  const definition: WorldDefinition = {
    ...shore,
    grid: { ...shore.grid, origin: { x: 0, z: 0 }, columns: 4, rows: 4 },
    landscape: {
      ...shore.landscape!,
      elevation: [
        {
          column: 0,
          row: 0,
          columns: 4,
          rows: 4,
          heights: Array.from({ length: 25 }, (_, i) => [6.2, 6.2, 6.2, 5.8, 5.4][i % 5]),
        },
      ],
    },
  };
  const { state } = setup(definition, {});
  const z = 2;

  const read = (x: number) => state.recovery.local({ x, y: terrainHeight(definition, x, z), z });

  expect(landSample(definition, { column: 1, row: 0 })).toBeNull();
  expect(terrainWaterAt(definition, 4.5, z)).toBeUndefined();
  expect(read(4.5)).toEqual({ habitat: 'shoreline', status: 'unmeasured' });
  expect(read(5.5)).toEqual({ habitat: 'water', source: 'lake', quality: 0 });
});

test('two mixed samples separated by a water strip cannot exchange land recovery', () => {
  const { pulse, value, local, state } = setup(
    world(6, [
      { id: 'canal', elevation: 6, runs: [2, 3].map((row) => ({ column: 32, row, length: 1 })) },
    ]),
  );
  pulse();
  expect(value()).toBe(0);
  expect(local()).toMatchObject({ status: 'waiting' });
  expect(state.quality('canal')).toBe(0);
});

test('a uniform chunk seeds its perimeter, preserving exact edge ownership', () => {
  const definition = { ...world(), grid: { ...world().grid, rows: 32 } };
  const { pulse, value, state } = setup(definition, { '0,0': { '*': 100 } });
  expect(state.recovery.targets).toHaveLength(16);
  pulse();
  expect(value()).toBe(1);
  expect(value(17)).toBe(0);
  expect(state.publication(true, false).restoredArea).toBe(4096);
});

test('a recovery-only backlog stays atomic and resumes in the same order after reconstruction', () => {
  const definition = { ...world(), grid: { ...world().grid, columns: 96, rows: 96 } };
  const chunks: LandscapeHealthChunks = {};
  for (let row = 47; row >= 0; row--)
    for (let column = row % 2; column < 48; column += 2) {
      const { chunk, slot } = environmentAddress({ column, row });
      (chunks[chunk] ??= {})[slot] = 80;
    }
  const { state } = setup(definition, chunks);
  const pending = state.plan([], {}, true);
  const snapshot = structuredClone(chunks);
  state.publication(true, true);
  for (let i = 0; i < 2048; i++) expect(pending.next().done).toBe(false);
  expect(chunks).toEqual(snapshot);
  expect(state.publication(false, false).chunks).toEqual({});
  const reverse = Object.fromEntries(Object.entries(snapshot).reverse());
  const resumed = setup(definition, reverse).state;
  expect(resumed.recovery.targets).toEqual(state.recovery.targets);
  const replay = resumed.plan([], {}, true);
  for (let i = 0; i < 2048; i++) replay.next();
  expect([...pending]).toHaveLength(256);
  expect([...replay]).toHaveLength(256);
  expect(reverse).toEqual(chunks);
  expect(resumed.average).toBe(40.5);
});

test.each([
  { epochTick: 180, recoveryTick: 200, status: 'polluted', finalHealth: 1 },
  { epochTick: 200, recoveryTick: 400, status: 'recovering', finalHealth: 2 },
])(
  'a legacy epoch on tick $epochTick keeps signed work and respects the next recovery window',
  ({ epochTick, recoveryTick, status, finalHealth }) => {
    const definition = world();
    const still = { x: 0, z: 0, sprint: false };
    // The epoch's frozen work spreads over the prototype rules' 6 m pollution radius.
    const initial = new Simulation(definition, { contentVersion: REVISED_OPENING.content.version });
    for (let tick = 0; tick < epochTick; tick++) initial.step(still);
    const snapshot = initial.capture();
    initial.dispose();
    const env = snapshot.resources.environment!;
    delete env.nextRecovery;
    delete env.suppressedLand;
    env.landscapeHealth = { '0,0': { '31': 100 }, '1,0': { '16': 2 } };
    // One point of direct restoration at the target and two points of damage over 68 m².
    env.epoch = { work: [work(16), work(0, 2 * 68)], visits: 1, returns: {} };
    const loaded = new Simulation(definition, { snapshot: preparePlayerSave(snapshot) });
    const resaved = new Simulation(definition, { snapshot: preparePlayerSave(loaded.capture()) });
    try {
      loaded.step(still);
      resaved.step(still);
      expect(loaded.capture()).toEqual(resaved.capture());
      expect(loaded.capture().resources.environment?.nextRecovery).toBe(recoveryTick);
      expect(loaded.view.factory!.environment!.localEcology).toMatchObject({ health: 1, status });
      for (let tick = epochTick + 1; tick <= recoveryTick; tick++) loaded.step(still);
      expect(loaded.view.factory!.environment!.localEcology).toMatchObject({
        health: finalHealth,
        status: 'recovering',
      });
    } finally {
      resaved.dispose();
      loaded.dispose();
    }
  },
);

test('a legacy v5 save recovers without machines, persists suppression and resumes mid-epoch', () => {
  const definition = world();
  const initial = new Simulation(definition);
  const snapshot = initial.capture();
  initial.dispose();
  const env = snapshot.resources.environment!;
  delete env.nextRecovery;
  delete env.suppressedLand;
  env.landscapeHealth = { '0,0': { '31': 100 } };
  env.detachedWork = [work(0, 4)];
  let sim = new Simulation(definition, { snapshot: preparePlayerSave(snapshot) });
  const still = { x: 0, z: 0, sprint: false };

  const advance = (n: number) => {
    for (let i = 0; i < n; i++) sim.step(still);
  };

  try {
    advance(25);
    const polluted = sim.capture();
    expect(polluted.resources.environment?.suppressedLand?.['1,0:16']).toBe(true);
    const invalid = structuredClone(polluted);
    invalid.resources.environment!.suppressedLand = { '99,0:0': true };
    expect(() => preparePlayerSave(invalid)).toThrow(/suppressed/i);
    const mistimed = structuredClone(polluted);
    mistimed.resources.environment!.nextRecovery = 201;
    expect(() => preparePlayerSave(mistimed)).toThrow(/recovery window/i);
    const clean = new Simulation(definition, { snapshot: preparePlayerSave(polluted) });
    advance(176);
    try {
      for (let i = 0; i < 176; i++) clean.step(still);
      expect(clean.capture()).toEqual(sim.capture());
    } finally {
      clean.dispose();
    }
    expect(sim.view.factory!.environment!.localEcology).toMatchObject({
      health: 0,
      status: 'recovering',
    });
    advance(198);
    const busy = sim.capture();
    sim.dispose();
    busy.resources.environment!.detachedWork = Array.from({ length: 500 }, (_, i) => ({
      ...work(0.000032),
      id: 'tiny-' + i,
    }));
    sim = new Simulation(definition, { snapshot: preparePlayerSave(busy) });
    advance(2);
    const partial = sim.capture();
    expect(partial.resources.environment!.epoch).toMatchObject({ visits: 2048, recovery: true });
    const resumed = new Simulation(definition, {
      snapshot: preparePlayerSave(savedCopy(partial)),
    });
    try {
      for (let i = 0; i < 220; i++) {
        sim.step(still);
        resumed.step(still);
      }
      expect(resumed.capture()).toEqual(sim.capture());
      expect(resumed.view.factory!.environment!.localEcology).toMatchObject({ health: 2.001 });
    } finally {
      resumed.dispose();
    }
  } finally {
    sim.dispose();
  }
});
