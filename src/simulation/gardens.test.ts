import { afterEach, expect, test } from 'vitest';
import { savedCopy } from '../../tests/support/save-fixture.ts';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import {
  ENVIRONMENT_SETTINGS as settings,
  GREENHOUSES,
  type GreenhouseKind,
  UTILITIES,
} from '../content/environment';
import { REGIONAL_OPENING } from '../content/opening';
import type { Garden } from '../contracts/environment';
import type { MachineKind } from '../contracts/factory';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldDefinition } from '../contracts/world';
import { UNIFORM_LAND_SLOT } from '../core/environment-grid';
import { treeSites } from '../core/tree-sites';
import { makeBuilding } from './construction';
import { Simulation } from './ecs-runtime';
import { newMachine } from './factory';
import { withGarden } from './gardens';
import { preparePlayerSave } from './player-save';

const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

/** 64 m of level land, so one environmental chunk covers it, with a one-cell lake in a corner. */
const definition: WorldDefinition = {
  version: 2,
  id: 'garden-fixture',
  grid: { origin: { x: -32, z: -32 }, columns: 32, rows: 32, metresPerCell: 2 },
  terrain: [],
  landscape: {
    defaultElevation: 6,
    elevation: [],
    elevationSpacing: 2,
    water: [{ id: 'lake', elevation: 6, runs: [{ column: 0, row: 0, length: 1 }] }],
  },
  spawn: { x: 1, y: 6, z: -2 },
  deposits: [],
  blockers: [],
};

/** A greenhouse at the middle of the map with a full tank of clean water, on two full batteries. */
function suppliedSave(greenhouse: GreenhouseKind = 'greenhouse'): SimulationSnapshot {
  const initial = new Simulation(definition);
  const snapshot = initial.capture();
  initial.dispose();
  for (const technology of REGIONAL_OPENING.technologies)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  snapshot.resources.nextEntityId = 100;
  const placements: readonly (readonly [MachineKind, number, number])[] = [
    [greenhouse, 32, 32],
    ['battery', 28, 32],
    ['battery', 28, 34],
  ];
  placements.forEach(([kind, column, row], i) => {
    const id = `building-${i + 1}`;
    const building = makeBuilding(definition, id, kind, { column, row }, 0);
    const machine = newMachine(kind, id, null);
    if (kind === 'battery') machine.utility!.charge = settings.batteryJoules;
    else {
      const volume = UTILITIES[greenhouse].litres;
      const [lake] = snapshot.resources.environment!.sources;
      lake.volume -= volume;
      lake.extracted += volume;
      machine.utility!.water = [{ source: lake.id, volume, quality: 100 }];
    }
    snapshot.entities.push({
      id,
      kind: 'building',
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      building,
      machine,
    });
    if (i)
      snapshot.resources.factory!.connections.push({
        id: `connection-${i + 20}`,
        from: 'building-1',
        fromPort: 'power',
        to: id,
        toPort: 'power',
      });
  });
  rebuildPhysics(snapshot);
  return snapshot;
}

function load(snapshot: SimulationSnapshot): Simulation {
  const sim = new Simulation(definition, { snapshot: preparePlayerSave(savedCopy(snapshot)) });
  owned.push(sim);
  return sim;
}

const run = (sim: Simulation, seconds: number) => {
  for (let step = 0; step < seconds * 20; step++) sim.step(still);
};

const gardens = (sim: Simulation) => sim.capture().resources.environment!.gardens ?? [];

test('a greenhouse moved a few metres stays in its garden, and one moved further starts another', () => {
  const first = withGarden([], { x: 10, z: 20 }, 16);
  expect(first).toEqual([{ id: 'garden:0', x: 10, z: 20, radius: 16 }]);
  expect(withGarden(first, { x: 13, z: 20 }, 16)).toBe(first);
  const second = withGarden(first, { x: 15, z: 20 }, 16);
  expect(second).toEqual([...first, { id: 'garden:1', x: 15, z: 20, radius: 16 }]);
  // A longer reach on the same spot is a larger garden.
  expect(withGarden(first, { x: 10, z: 20 }, 24)).toHaveLength(2);
});

test('a supplied greenhouse on dead land starts one garden that outlives it', () => {
  const sim = load(suppliedSave());
  expect(gardens(sim)).toEqual([]);
  run(sim, 1.1);
  const { position } = sim.view.buildings!.find(({ id }) => id === 'building-1')!;
  const expected = [
    { id: 'garden:0', x: position.x, z: position.z, radius: GREENHOUSES.greenhouse.reach },
  ];
  expect(gardens(sim)).toEqual(expected);
  expect(sim.view.factory!.environment!.gardens).toEqual(expected);
  run(sim, 3);
  expect(gardens(sim)).toEqual(expected);

  const [result] = sim.step(still, [
    { type: 'factory-dismantle', target: 'building-1', confirmed: true },
  ]).commandResults;
  expect(result).toEqual({ accepted: true, reason: null });
  run(sim, 1);
  const reloaded = load(sim.capture());
  run(reloaded, 1);
  expect(gardens(reloaded)).toEqual(expected);
});

test('each better greenhouse works faster, for twice the power and water, over a larger garden', () => {
  const measure = (kind: GreenhouseKind) => {
    const sim = load(suppliedSave(kind));
    run(sim, 5);
    const [lake] = sim.capture().resources.environment!.sources;
    const { restorationRate } = sim.view.factory!.environment!;
    const machine = sim.capture().entities.find(({ id }) => id === 'building-1')!.machine!;
    return {
      litres: Number(lake.consumed.toFixed(6)),
      watts: machine.allocated,
      restorationRate,
      reach: gardens(sim).map(({ radius }) => radius),
    };
  };

  expect(measure('greenhouse')).toEqual({
    litres: 1,
    watts: 180,
    restorationRate: 70,
    reach: [16],
  });
  expect(measure('heated-greenhouse')).toEqual({
    litres: 2,
    watts: 360,
    restorationRate: 160,
    reach: [24],
  });
  expect(measure('glasshouse')).toEqual({
    litres: 4,
    watts: 720,
    restorationRate: 360,
    reach: [36],
  });
});

test('a heated greenhouse on an old garden keeps that garden and plants the land around it', () => {
  const snapshot = suppliedSave('heated-greenhouse');
  const { x, z } = snapshot.entities.find(({ id }) => id === 'building-1')!.building!.position;
  const old: Garden = { id: 'garden:0', x, z, radius: GREENHOUSES.greenhouse.reach };
  snapshot.resources.environment!.gardens = [old];
  const sim = load(snapshot);
  run(sim, 2);
  expect(gardens(sim)).toEqual([old, { id: 'garden:1', x, z, radius: 24 }]);

  // No tree outside the clearing is lost, so upgrading never thins what already grew.
  // One 64 m patch of plants covers the whole map.
  const trees = (planted: readonly Garden[]) => treeSites(definition, -32, -32, planted);

  const before = trees([old]);
  const after = new Set(trees(gardens(sim)).map((tree) => `${tree.x},${tree.z}`));
  expect(before.length).toBeGreaterThan(10);
  expect(before.every((tree) => after.has(`${tree.x},${tree.z}`))).toBe(true);
  expect(after.size).toBeGreaterThan(before.length * 1.5);
});

test('a greenhouse on healthy land has no work, so it starts no garden', () => {
  const snapshot = suppliedSave();
  const health = snapshot.resources.environment!.landscapeHealth!;
  // The lake owns part of the first chunk, so its land is listed sample by sample.
  health['0,0'] = Object.fromEntries(Array.from({ length: 256 }, (_, slot) => [String(slot), 100]));
  expect(health['0,0']).not.toHaveProperty(UNIFORM_LAND_SLOT);
  const sim = load(snapshot);
  run(sim, 3);
  expect(gardens(sim)).toEqual([]);
});

test('a save from before gardens loads, and its working greenhouse then starts one', () => {
  const sim = load(suppliedSave());
  run(sim, 2);
  const older = sim.capture();
  delete older.resources.environment!.gardens;
  const reloaded = load(older);
  expect(gardens(reloaded)).toEqual([]);
  run(reloaded, 1.1);
  expect(gardens(reloaded)).toHaveLength(1);
});

const garden: Garden = { id: 'garden:0', x: 1, z: 1, radius: 16 };

test.each([
  ['outside the map', [{ ...garden, x: 33 }]],
  ['with a repeated ID', [garden, { ...garden, x: 11 }]],
  ['without a radius', [{ ...garden, radius: 0 }]],
  ['with an unknown field', [{ ...garden, health: 1 }]],
])('a save with a garden %s is refused', (_, invalid) => {
  const snapshot = suppliedSave();
  snapshot.resources.environment!.gardens = [garden];
  expect(() => preparePlayerSave(snapshot)).not.toThrow();
  snapshot.resources.environment!.gardens = invalid;
  expect(() => preparePlayerSave(snapshot)).toThrow(/garden|environmental record/i);
});
