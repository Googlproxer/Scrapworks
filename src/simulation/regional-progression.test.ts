import assert from 'node:assert/strict';
import { afterEach, expect, test } from 'vitest';
import {
  ENVIRONMENT_SETTINGS as settings,
  energyRules,
  PROTOTYPE_ENERGY_RULES,
  REGIONAL_ENERGY_RULES,
} from '../content/environment';
import { canFabricate, configurableMachine, machineRunsRecipe } from '../content/first-factory';
import { RESEARCH_ROADMAP } from '../content/first-factory';
import {
  LEGACY_OPENING,
  NEW_GAME_OPENING,
  openingCatalogue,
  REGIONAL_OPENING,
  REVISED_OPENING,
  validateOpeningCatalogue,
} from '../content/opening';
import type { MachineKind } from '../contracts/factory';
import type { ItemStack, SimulationSnapshot } from '../contracts/simulation';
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

interface Worker {
  readonly kind: MachineKind;
  readonly recipe: string;
  readonly input: readonly ItemStack[];
  readonly mitigated?: boolean;
}

/** A researched regional save with one loaded machine on two charged batteries. */
function machineSave({ kind: worker, recipe, input, mitigated }: Worker) {
  const definition = landscape();
  const initial = own(new Simulation(definition));
  const snapshot = initial.capture();
  assert.equal(snapshot.contentVersion, NEW_GAME_OPENING.content.version);
  for (const technology of catalogue.technologies) {
    if (technology.id === 'pollution-mitigation' && !mitigated) continue;
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  }
  snapshot.resources.nextEntityId = 100;
  snapshot.resources.environment!.landscapeHealth = halfHealth(definition);
  const placements: readonly (readonly [MachineKind, number, number])[] = [
    [worker, 10, 10],
    ['battery', 6, 10],
    ['battery', 6, 12],
  ];
  placements.forEach(([kind, column, row], i) => {
    const id = `building-${i + 1}`;
    const building = makeBuilding(definition, id, kind, { column, row }, 0);
    const machine = newMachine(kind, id, null);
    if (kind === 'battery') machine.utility!.charge = settings.batteryJoules;
    else {
      machine.recipe = recipe;
      assert(transact(machine.input, [], input, content));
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

const smelterSave = (options: { mitigated?: boolean; ore?: number; coal?: number } = {}) =>
  machineSave({
    kind: 'smelter',
    recipe: 'smelt-iron-plate',
    input: [
      { item: 'iron-ore', quantity: options.ore ?? 8 },
      { item: 'coal', quantity: options.coal ?? 4 },
    ],
    mitigated: options.mitigated,
  });

const smelter = (snapshot: SimulationSnapshot) =>
  snapshot.entities.find((entity) => entity.id === 'building-1')!.machine!;

test('new games use the regional catalogue, where only smelters refine ore', () => {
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
  // Each smelting recipe runs only in its own smelter, and only once its technology is researched.
  const smelters = {
    'fire-iron-plate': ['coal-smelter', 'ore-smelting'],
    'fire-copper-coil': ['coal-smelter', 'ore-smelting'],
    'smelt-iron-plate': ['smelter', 'electric-smelting'],
    'smelt-copper-coil': ['smelter', 'electric-smelting'],
  } as const;
  for (const [id, [machine, technology]] of Object.entries(smelters)) {
    const entry = recipe(id);
    assert.equal(entry.technology, technology, id);
    assert(!entry.handcraft && !entry.minifab, id);
    for (const kind of ['coal-smelter', 'smelter', 'basic-fabricator', 'medium-fabricator'])
      assert.equal(machineRunsRecipe(kind, entry, allResearch), kind === machine, `${id} ${kind}`);
    assert(
      !machineRunsRecipe(
        machine,
        entry,
        allResearch.filter((other) => other !== technology),
      ),
    );
    for (const tier of ['basic', 'medium', 'advanced'] as const)
      assert(!canFabricate(entry, tier, allResearch));
  }
  assert(!machineRunsRecipe('smelter', recipe('mechanical-part'), allResearch));
  assert(configurableMachine('coal-smelter') && configurableMachine('smelter'));
  assert(!configurableMachine('recycler'));
  // The coal-fired Smelter makes twice as much per batch, for a coal of fuel on top of the carbon.
  assert.deepEqual(recipe('fire-iron-plate').inputs, [
    { item: 'iron-ore', quantity: 4 },
    { item: 'coal', quantity: 4 },
  ]);
  assert.deepEqual(recipe('fire-iron-plate').outputs, [{ item: 'plate', quantity: 4 }]);

  const technology = (id: string) => catalogue.technologies.find((entry) => entry.id === id)!;

  assert.deepEqual(technology('ore-smelting').requires, ['coal-power', 'extraction']);
  assert.deepEqual(technology('electric-smelting').requires, [
    'ore-smelting',
    'advanced-fabrication',
  ]);
  assert.deepEqual(technology('electric-smelting').costs, [
    { item: 'research-kit', quantity: 20 },
    { item: 'survey-kit', quantity: 20 },
  ]);

  const blueprint = (id: string) => catalogue.blueprints.find((entry) => entry.id === id)!;

  assert.equal(blueprint('coal-smelter').technology, 'ore-smelting');
  assert.equal(blueprint('smelter').technology, 'electric-smelting');
  assert(blueprint('smelter').inputs.some((input) => input.item === 'circuit-board'));
  assert(recipe('assemble-coal-smelter').handcraft && recipe('assemble-smelter').handcraft);

  // Saves made before this version keep the prototype coal and pollution rules and no Smelter.
  for (const older of [LEGACY_OPENING, REVISED_OPENING]) {
    assert.equal(energyRules(older), PROTOTYPE_ENERGY_RULES);
    assert(!older.recipes.some((entry) => entry.machine));
    assert(!Object.hasOwn(older.content.items, 'smelter'));
    assert(!Object.hasOwn(older.content.items, 'coal-smelter'));
  }
  assert.equal(PROTOTYPE_ENERGY_RULES.coalJoules, settings.coalJoules);
});

test('the heated greenhouse needs copper and Survey kits, and only regional games have it', () => {
  const technology = catalogue.technologies.find(({ id }) => id === 'heated-greenhouse')!;
  assert.deepEqual(technology.requires, ['greenhouse', 'ore-smelting', 'advanced-fabrication']);
  assert.deepEqual(technology.costs, [
    { item: 'research-kit', quantity: 20 },
    { item: 'survey-kit', quantity: 20 },
  ]);
  assert.equal(technology.seconds, 600);

  const assembly = recipe('assemble-heated-greenhouse');
  assert.equal(assembly.technology, 'heated-greenhouse');
  assert(assembly.inputs.some(({ item }) => item === 'copper-coil'));
  // It can be built by hand like the first greenhouse, or by the Advanced Fabricator.
  assert(assembly.handcraft && assembly.minifab);
  assert(canFabricate(assembly, 'advanced', allResearch));
  // The first greenhouse still costs only what scrap can make.
  assert.deepEqual(
    recipe('assemble-greenhouse').inputs.map(({ item }) => item),
    ['plate', 'mechanical-part', 'electrical-part'],
  );
  for (const older of [LEGACY_OPENING, REVISED_OPENING]) {
    assert(!older.content.technologies.includes('heated-greenhouse'));
    assert(!Object.hasOwn(older.content.items, 'heated-greenhouse'));
  }
});

test('the glasshouse needs Ecology kits and glass from silica, and only regional games have it', () => {
  const technology = catalogue.technologies.find(({ id }) => id === 'glasshouse')!;
  assert.deepEqual(technology.requires, ['heated-greenhouse', 'horticulture']);
  assert.deepEqual(technology.costs, [
    { item: 'research-kit', quantity: 40 },
    { item: 'survey-kit', quantity: 40 },
    { item: 'ecology-kit', quantity: 40 },
  ]);
  assert.equal(technology.seconds, 2400);

  const value = (items: readonly ItemStack[]) =>
    items.reduce((total, item) => total + content.items[item.item].solidValue * item.quantity, 0);

  const electric = recipe('smelt-glass'),
    fired = recipe('fire-glass');
  assert(electric.inputs.every(({ item }) => item === 'silica'));
  assert.equal(value(electric.inputs), value(electric.outputs));
  // Coal is only the smelter's fuel, so it adds nothing to the glass.
  assert.equal(value(fired.outputs), value(fired.inputs.filter(({ item }) => item === 'silica')));
  for (const [kind, entry] of [
    ['smelter', electric],
    ['coal-smelter', fired],
  ] as const) {
    assert(machineRunsRecipe(kind, entry, allResearch));
    assert(!machineRunsRecipe(kind, entry, ['ore-smelting', 'electric-smelting', 'ceramics']));
  }

  const assembly = recipe('assemble-glasshouse');
  assert(assembly.inputs.some(({ item }) => item === 'glass'));
  // It can be built by hand like the other greenhouses, or by the Advanced Fabricator.
  assert(assembly.handcraft && assembly.minifab);
  assert(canFabricate(assembly, 'advanced', allResearch));
  for (const older of [LEGACY_OPENING, REVISED_OPENING])
    for (const item of ['glasshouse', 'glass']) assert(!Object.hasOwn(older.content.items, item));
});

test('regional coal burns a coal every 4 s and steel smelting pollutes like a generator at full output', () => {
  assert.equal(energyRules(catalogue), REGIONAL_ENERGY_RULES);
  assert.equal(REGIONAL_ENERGY_RULES.coalJoules / settings.coalWatts, 4);
  const steel = recipe('smelt-iron-plate');
  const coal = steel.inputs.find((input) => input.item === 'coal')!.quantity;
  assert.equal(
    (coal * REGIONAL_ENERGY_RULES.smeltingPollutionPerCoal) / steel.seconds,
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
  // Four 2 s cycles each consume one coal as carbon.
  expect(raw.emitted).toBeCloseTo(4 * REGIONAL_ENERGY_RULES.smeltingPollutionPerCoal, 6);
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
  for (const id of Object.keys(older.resources.research))
    if (!REVISED_OPENING.content.technologies.includes(id)) delete older.resources.research[id];
  assert.throws(() => assertSnapshot(older, REVISED_OPENING.content), /content version/);
});

test('the Advanced Fabricator alone assembles Survey kits from parts that need smelted copper', () => {
  const value = (items: readonly ItemStack[]) =>
    items.reduce((total, item) => total + content.items[item.item].solidValue * item.quantity, 0);

  const tiers = {
    'smelt-copper-coil': 'smelter',
    frame: 'basic-fabricator',
    gearbox: 'medium-fabricator',
    'circuit-board': 'medium-fabricator',
    'survey-research-kit': 'advanced-fabricator',
  } as const;
  const machines = ['smelter', 'basic-fabricator', 'medium-fabricator', 'advanced-fabricator'];
  for (const [id, kind] of Object.entries(tiers)) {
    const entry = recipe(id);
    assert.equal(value(entry.inputs), value(entry.outputs), id);
    for (const other of machines)
      assert.equal(machineRunsRecipe(other, entry, allResearch), other === kind, `${id} ${other}`);
  }
  // Only steel needs carbon; copper smelts on electricity alone.
  assert.deepEqual(recipe('smelt-copper-coil').inputs, [{ item: 'copper-ore', quantity: 2 }]);
  const survey = recipe('survey-research-kit');
  assert.deepEqual(survey.outputs, [{ item: 'survey-kit', quantity: 1 }]);
  assert(!survey.handcraft && !survey.minifab);
  assert(recipe('frame').handcraft && recipe('circuit-board').minifab);
  assert(!machineRunsRecipe('advanced-fabricator', survey, ['medium-fabrication']));

  // The roadmap's Advanced fabrication is now a priced technology with its own blueprint.
  const advanced = catalogue.technologies.find((entry) => entry.id === 'advanced-fabrication')!;
  const roadmap = RESEARCH_ROADMAP.find((entry) => entry.id === 'advanced-fabrication')!;
  assert.deepEqual(advanced.requires, roadmap.requires);
  assert.equal(
    catalogue.blueprints.find((entry) => entry.id === 'advanced-fabricator')!.technology,
    'advanced-fabrication',
  );
  // Advanced Fabricators also assemble three-input equipment such as the recycler.
  assert(machineRunsRecipe('advanced-fabricator', recipe('assemble-recycler'), allResearch));
});

test('tier 1 kit technologies cost more Basic kits, each carrying 10 s of field work', () => {
  const costs = {
    'sorting-logistics': 10,
    'power-pylons': 10,
    storage: 15,
    'water-treatment': 20,
    greenhouse: 30,
    'coal-power': 20,
    'pollution-mitigation': 25,
    'ore-smelting': 15,
    'advanced-fabrication': 20,
  };
  for (const [id, kits] of Object.entries(costs)) {
    const technology = catalogue.technologies.find((entry) => entry.id === id)!;
    assert.deepEqual(technology.costs, [{ item: 'research-kit', quantity: kits }], id);
    assert.equal(technology.seconds, kits * 10);
  }
  // Older saves keep today's prices.
  const revised = REVISED_OPENING.technologies.find((entry) => entry.id === 'coal-power')!;
  assert.deepEqual(revised.costs, [{ item: 'research-kit', quantity: 4 }]);
  assert.equal(
    catalogue.technologies.find((entry) => entry.id === 'coal-power')!.name,
    'Coal power',
  );
});

test('a powered Advanced Fabricator turns frames, gearboxes and circuit boards into Survey kits', () => {
  const sim = own(
    new Simulation(landscape(), {
      snapshot: machineSave({
        kind: 'advanced-fabricator',
        recipe: 'survey-research-kit',
        input: [
          { item: 'gearbox', quantity: 2 },
          { item: 'circuit-board', quantity: 2 },
          { item: 'frame', quantity: 2 },
        ],
      }),
    }),
  );
  run(sim, 30);
  const saved = sim.capture();
  const machine = saved.entities.find((entity) => entity.id === 'building-1')!.machine!;
  assert.equal(quantity(machine.output, 'survey-kit'), 2);
  assert.equal(saved.resources.productionTotals['survey-kit'], 2);
  assert.equal(machine.emissions, undefined);
  assert.equal(sim.view.factory!.environment!.pollutionRate, 0);
  assert.doesNotThrow(() => assertSnapshot(saved, content));
});

test('Ecology kits come from silica, seedlings and parts, and no step gains or loses material', () => {
  const value = (items: readonly ItemStack[]) =>
    items.reduce((total, item) => total + content.items[item.item].solidValue * item.quantity, 0);

  const steps = {
    'smelt-ceramic': 'smelter',
    planter: 'medium-fabricator',
    'ecology-research-kit': 'advanced-fabricator',
  } as const;
  for (const [id, kind] of Object.entries(steps)) {
    const entry = recipe(id);
    assert.equal(value(entry.inputs), value(entry.outputs), id);
    for (const other of [
      'smelter',
      'coal-smelter',
      'basic-fabricator',
      'medium-fabricator',
      'advanced-fabricator',
    ])
      assert.equal(machineRunsRecipe(other, entry, allResearch), other === kind, `${id} ${other}`);
  }
  assert.equal(value(recipe('seedling-tray').inputs), value(recipe('seedling-tray').outputs));
  assert(machineRunsRecipe('coal-smelter', recipe('fire-ceramic'), allResearch));
  // Coal is only the smelter's fuel here, so it adds nothing to the ceramic.
  assert.equal(
    value(recipe('fire-ceramic').outputs) * 2,
    value(recipe('smelt-ceramic').outputs) * 4,
  );
  assert(recipe('planter').handcraft && !recipe('ecology-research-kit').handcraft);
  assert(!recipe('seedling-tray').handcraft && !recipe('seedling-tray').minifab);

  const horticulture = catalogue.technologies.find(({ id }) => id === 'horticulture')!;
  assert.deepEqual(horticulture.requires, ['greenhouse', 'ceramics']);
  // The kit cannot be part of the price of the research that unlocks it.
  assert(horticulture.costs.every(({ item }) => item !== 'ecology-kit'));
});

test('a powered Advanced Fabricator turns seedling trays, boards and gearboxes into Ecology kits', () => {
  const sim = own(
    new Simulation(landscape(), {
      snapshot: machineSave({
        kind: 'advanced-fabricator',
        recipe: 'ecology-research-kit',
        input: [
          { item: 'seedling-tray', quantity: 2 },
          { item: 'circuit-board', quantity: 2 },
          { item: 'gearbox', quantity: 2 },
        ],
      }),
    }),
  );
  run(sim, 30);
  const { machine } = sim.capture().entities.find(({ id }) => id === 'building-1')!;
  assert.equal(quantity(machine!.output, 'ecology-kit'), 2);
});

test('copper smelting is electric and leaves the land clean', () => {
  const sim = own(
    new Simulation(landscape(), {
      snapshot: machineSave({
        kind: 'smelter',
        recipe: 'smelt-copper-coil',
        input: [{ item: 'copper-ore', quantity: 8 }],
      }),
    }),
  );
  let emitted = 0;
  for (let n = 0; n < 240; n++) {
    sim.step(still);
    emitted += sim.view.factory!.environment!.pollutionRate * 0.05;
  }
  const saved = sim.capture();
  const machine = saved.entities.find((entity) => entity.id === 'building-1')!.machine!;
  assert.equal(quantity(machine.output, 'copper-coil'), 4);
  assert.equal(quantity(machine.input, 'copper-ore'), 0);
  assert.equal(emitted, 0);
  assert.equal(machine.emissions, undefined);
});

test('a coal-fired Smelter doubles steel output and every coal it burns pollutes', () => {
  const sim = own(
    new Simulation(landscape(), {
      snapshot: machineSave({
        kind: 'coal-smelter',
        recipe: 'fire-iron-plate',
        input: [
          { item: 'iron-ore', quantity: 8 },
          { item: 'coal', quantity: 8 },
        ],
      }),
    }),
  );
  let emitted = 0;
  for (let n = 0; n < 120; n++) {
    sim.step(still);
    emitted += sim.view.factory!.environment!.pollutionRate * 0.05;
  }
  const saved = sim.capture();
  const machine = saved.entities.find((entity) => entity.id === 'building-1')!.machine!;
  // Two 2 s batches: 8 plates, twice an Electric Smelter's rate, from 8 coal of carbon and fuel.
  assert.equal(quantity(machine.output, 'plate'), 8);
  assert.equal(quantity(machine.input, 'coal'), 0);
  expect(emitted).toBeCloseTo(8 * REGIONAL_ENERGY_RULES.smeltingPollutionPerCoal, 6);
  assert.doesNotThrow(() => assertSnapshot(saved, content));
});
