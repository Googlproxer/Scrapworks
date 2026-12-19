import assert from 'node:assert/strict';
import { afterEach, expect, test } from 'vitest';
import {
  ENVIRONMENT_SETTINGS as settings,
  energyRules,
  PROTOTYPE_ENERGY_RULES,
  REGIONAL_ENERGY_RULES,
} from '../content/environment';
import { canFabricate, configurableMachine, machineRunsRecipe } from '../content/first-factory';
import {
  LEGACY_OPENING,
  NEW_GAME_OPENING,
  openingCatalogue,
  REGIONAL_OPENING,
  REVISED_OPENING,
  validateOpeningCatalogue,
} from '../content/opening';
import type { MachineKind } from '../contracts/factory';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldDefinition } from '../contracts/world';
import type { EnvironmentalWork, LandscapeHealthChunks } from '../contracts/environment';
import {
  environmentAddress,
  environmentCell,
  ENVIRONMENT_SAMPLE_METRES,
} from '../core/environment-grid';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { assertSnapshot } from './capture';
import { makeBuilding } from './construction';
import { quantity, transact } from './domain/inventory';
import { Simulation } from './ecs-runtime';
import { newMachine } from './factory';
import { LandscapeHealth } from './landscape-health';
import { preparePlayerSave } from './player-save';
import { lakeSources } from './water';

const catalogue = REGIONAL_OPENING;
const content = catalogue.content;
const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

const own = (sim: Simulation) => {
  owned.push(sim);
  return sim;
};

const run = (sim: Simulation, seconds: number) => {
  for (let n = 0; n < Math.round(seconds * 20); n++) sim.step(still);
};

const recipe = (id: string) => catalogue.recipes.find((entry) => entry.id === id)!;

const allResearch = catalogue.technologies.map((technology) => technology.id);

/** A level 40 m landscape whose land starts half restored, so pollution has room to show. */
function landscape(): WorldDefinition {
  return {
    version: 2,
    id: 'smelting',
    grid: { origin: { x: -20, z: -20 }, columns: 20, rows: 20, metresPerCell: 2 },
    landscape: { defaultElevation: 6, elevation: [], elevationSpacing: 2, water: [] },
    terrain: [],
    spawn: { x: -15, y: 6, z: -15 },
    deposits: [],
    blockers: [],
  };
}

function halfHealth(definition: WorldDefinition): LandscapeHealthChunks {
  const chunks: LandscapeHealthChunks = {};
  const { columns, rows, metresPerCell } = definition.grid;
  const ratio = ENVIRONMENT_SAMPLE_METRES / metresPerCell;
  for (let row = 0; row < rows / ratio; row++)
    for (let column = 0; column < columns / ratio; column++) {
      const { chunk, slot } = environmentAddress({ column, row });
      (chunks[chunk] ??= {})[slot] = 50;
    }
  return chunks;
}

/** Land health in the 4 m environment sample at a sample column and row. */
const landAt = (chunks: LandscapeHealthChunks, column: number, row: number) => {
  const { chunk, slot } = environmentAddress({ column, row });
  return chunks[chunk]?.[slot] ?? 0;
};

/** A researched regional save with a loaded Smelter on two charged batteries. */
function smelterSave(options: { mitigated?: boolean; ore?: number; coal?: number } = {}) {
  const definition = landscape();
  const initial = own(new Simulation(definition));
  const snapshot = initial.capture();
  assert.equal(snapshot.contentVersion, NEW_GAME_OPENING.content.version);
  for (const technology of catalogue.technologies) {
    if (technology.id === 'pollution-mitigation' && !options.mitigated) continue;
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  }
  snapshot.resources.nextEntityId = 100;
  snapshot.resources.environment!.landscapeHealth = halfHealth(definition);
  const placements: readonly (readonly [MachineKind, number, number])[] = [
    ['smelter', 10, 10],
    ['battery', 6, 10],
    ['battery', 6, 12],
  ];
  placements.forEach(([kind, column, row], i) => {
    const id = `building-${i + 1}`;
    const building = makeBuilding(definition, id, kind, { column, row }, 0);
    const machine = newMachine(kind, id, null);
    if (kind === 'battery') machine.utility!.charge = settings.batteryJoules;
    else {
      machine.recipe = 'smelt-iron-plate';
      assert(
        transact(
          machine.input,
          [],
          [
            { item: 'iron-ore', quantity: options.ore ?? 8 },
            { item: 'coal', quantity: options.coal ?? 4 },
          ],
          content,
        ),
      );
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

const smelter = (snapshot: SimulationSnapshot) =>
  snapshot.entities.find((entity) => entity.id === 'building-1')!.machine!;

test('new games use the regional catalogue, where only the Smelter refines ore with coal', () => {
  assert.equal(NEW_GAME_OPENING, REGIONAL_OPENING);
  assert.equal(openingCatalogue('regional-progression-1'), REGIONAL_OPENING);
  assert.doesNotThrow(() =>
    validateOpeningCatalogue(catalogue.recipes, catalogue.technologies, catalogue),
  );

  const smelt = recipe('smelt-iron-plate');
  assert.deepEqual(smelt.inputs, [
    { item: 'iron-ore', quantity: 2 },
    { item: 'coal', quantity: 1 },
  ]);
  assert.deepEqual(smelt.outputs, [{ item: 'plate', quantity: 2 }]);
  assert(!smelt.handcraft && !smelt.minifab);
  assert(machineRunsRecipe('smelter', smelt, allResearch));
  assert(
    !machineRunsRecipe(
      'smelter',
      smelt,
      allResearch.filter((id) => id !== 'ore-smelting'),
    ),
  );
  for (const tier of ['basic', 'medium'] as const) assert(!canFabricate(smelt, tier, allResearch));
  for (const kind of ['basic-fabricator', 'medium-fabricator', 'recycler'])
    assert(!machineRunsRecipe(kind, smelt, allResearch));
  assert(!machineRunsRecipe('smelter', recipe('mechanical-part'), allResearch));
  assert(configurableMachine('smelter') && !configurableMachine('recycler'));

  const ore = catalogue.technologies.find((technology) => technology.id === 'ore-smelting')!;
  assert.deepEqual(ore.requires, ['coal-power', 'extraction']);
  assert.equal(
    catalogue.blueprints.find((blueprint) => blueprint.id === 'smelter')!.technology,
    'ore-smelting',
  );
  assert(recipe('assemble-smelter').handcraft);

  // Saves made before this version keep the prototype coal and pollution rules and no Smelter.
  for (const older of [LEGACY_OPENING, REVISED_OPENING]) {
    assert.equal(energyRules(older), PROTOTYPE_ENERGY_RULES);
    assert(!older.recipes.some((entry) => entry.machine));
    assert(!Object.hasOwn(older.content.items, 'smelter'));
  }
  assert.equal(PROTOTYPE_ENERGY_RULES.coalJoules, settings.coalJoules);
});

test('regional coal burns a coal every 4 s and a smelter pollutes like a generator at full output', () => {
  assert.equal(energyRules(catalogue), REGIONAL_ENERGY_RULES);
  assert.equal(REGIONAL_ENERGY_RULES.coalJoules / settings.coalWatts, 4);
  assert.equal(
    REGIONAL_ENERGY_RULES.smelterPollutionPerSecond,
    settings.coalWatts * REGIONAL_ENERGY_RULES.coalPollutionPerJoule,
  );
});

test('regional pollution spreads over 20 m while older rules keep their 6 m reach', () => {
  const definition: WorldDefinition = {
    ...landscape(),
    grid: { origin: { x: -40, z: -4 }, columns: 40, rows: 4, metresPerCell: 2 },
    spawn: { x: 1, y: 6, z: 1 },
  };
  const emission: EnvironmentalWork = {
    id: 'smelter',
    kind: 'smelter',
    position: definition.spawn,
    positive: 0,
    negative: 400,
  };

  const spread = (radius: number) => {
    const chunks = halfHealth(definition);
    const state = new LandscapeHealth(definition, chunks, lakeSources(definition), {}, radius);
    const steps = [...state.plan([emission], {}, false)];
    assert(steps.length > 0);
    return chunks;
  };

  // The source stands in sample column 10; the centre of column 7 is 12 m away.
  const prototype = spread(PROTOTYPE_ENERGY_RULES.pollutionRadius);
  const regional = spread(REGIONAL_ENERGY_RULES.pollutionRadius);
  expect(landAt(prototype, 10, 1)).toBeLessThan(50);
  expect(landAt(prototype, 7, 1)).toBe(50);
  expect(landAt(regional, 7, 1)).toBeLessThan(50);
  expect(landAt(regional, 10, 1)).toBeGreaterThan(landAt(prototype, 10, 1));
});

test('a powered Smelter turns ore and coal into plates and pollutes only while it works', () => {
  const measure = (mitigated: boolean) => {
    const sim = own(new Simulation(landscape(), { snapshot: smelterSave({ mitigated }) }));
    let emitted = 0;
    for (let n = 0; n < 240; n++) {
      sim.step(still);
      emitted += sim.view.factory!.environment!.pollutionRate * 0.05;
    }
    const saved = sim.capture();
    const machine = smelter(saved);
    assert.equal(quantity(machine.output, 'plate'), 8);
    assert.equal(quantity(machine.input, 'iron-ore'), 0);
    assert.equal(quantity(machine.input, 'coal'), 0);
    assert.equal(saved.resources.productionTotals.plate, 8);
    assert.equal(machine.job, null);
    // Idle smelting adds nothing more.
    run(sim, 2);
    assert.equal(sim.view.factory!.environment!.pollutionRate, 0);
    const { x, z } = saved.entities.find((entity) => entity.id === 'building-1')!.building!
      .position;
    const { column, row } = environmentCell(saved.definition, x, z);
    return { emitted, land: landAt(saved.resources.environment!.landscapeHealth!, column, row) };
  };

  const raw = measure(false);
  // Four 2 s cycles at full power, each second polluting like a full-output coal generator.
  expect(raw.emitted).toBeCloseTo(4 * 2 * REGIONAL_ENERGY_RULES.smelterPollutionPerSecond, 6);
  expect(raw.land).toBeLessThan(50);
  expect(measure(true).emitted).toBeCloseTo(raw.emitted * 0.6, 6);
});

test('a Smelter’s pending emissions continue identically after a durable save', () => {
  const a = own(new Simulation(landscape(), { snapshot: smelterSave({ ore: 40, coal: 20 }) }));
  run(a, 3.3);
  const saved = preparePlayerSave(a.capture());
  assert(smelter(saved).emissions! > 0);
  assert(smelter(saved).job);
  assert.doesNotThrow(() => assertSnapshot(saved, content));
  const b = own(new Simulation(saved.definition, { snapshot: saved }));
  for (let i = 0; i < 400; i++) {
    a.step(still);
    b.step(still);
  }
  assert.deepEqual(a.capture(), b.capture());

  const battery = structuredClone(saved);
  battery.entities.find((entity) => entity.id === 'building-2')!.machine!.emissions = 1;
  assert.throws(() => assertSnapshot(battery, content), /emissions/);
  const older = structuredClone(saved);
  older.contentVersion = REVISED_OPENING.content.version;
  delete older.resources.research['ore-smelting'];
  assert.throws(() => assertSnapshot(older, REVISED_OPENING.content), /content version/);
});
