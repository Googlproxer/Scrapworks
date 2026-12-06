import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import type {
  BuildingView,
  WorldCommand,
  WorldDefinition,
  WorldView,
} from '../src/contracts/world';
import { assertLocalDiagnostic } from './testing/local-only.ts';

assertLocalDiagnostic('Modular construction grid qualification');
const root = path.resolve(import.meta.dirname, '..');
const baseline = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const still = { x: 0, z: 0, sprint: false };
const server = (checkout: string) =>
  createServer({
    root: checkout,
    configFile: false,
    resolve: { tsconfigPaths: true },
    server: { middlewareMode: true, hmr: false },
    logLevel: 'error',
  });

async function implementationCheck() {
  const modules = await server(root);
  try {
    const { Simulation } = (await modules.ssrLoadModule(
      '/src/simulation/ecs-runtime.ts',
    )) as typeof import('../src/simulation/ecs-runtime');
    const { openingCatalogue } = (await modules.ssrLoadModule(
      '/src/content/opening.ts',
    )) as typeof import('../src/content/opening');
    const { preparePlayerSave } = (await modules.ssrLoadModule(
      '/src/simulation/player-save.ts',
    )) as typeof import('../src/simulation/player-save');
    const map = JSON.parse(
      await readFile(path.join(root, 'public/scene/worlds/game.json'), 'utf8'),
    ) as WorldDefinition;
    const fresh = new Simulation(map);
    const capture = fresh.capture();
    fresh.dispose();
    const catalogue = openingCatalogue(capture.contentVersion);
    assert(catalogue, `Unsupported fixture content version: ${capture.contentVersion}`);
    for (const tech of catalogue.technologies)
      capture.resources.research[tech.id] = {
        unlocked: true,
        work: tech.seconds,
        consumed: Object.fromEntries(tech.costs.map((cost) => [cost.item, cost.quantity])),
      };
    const player = capture.entities.find((entity) => entity.kind === 'player')!;
    player.inventory!.slots.splice(
      0,
      5,
      { item: 'wind-turbine', quantity: 1 },
      { item: 'extractor', quantity: 1 },
      { item: 'recycler', quantity: 1 },
      { item: 'basic-fabricator', quantity: 1 },
      { item: 'power-connection', quantity: 3 },
    );
    const sim = new Simulation(map, { snapshot: capture });
    const command = (input: WorldCommand) => {
      const result = sim.step(still, [input]).commandResults[0];
      assert(result.accepted, JSON.stringify({ input, result, player: sim.view.player.position }));
    };
    const walk = (axis: 'x' | 'z', value: number) => {
      for (let step = 0; step < 160; step++) {
        const distance = value - sim.view.player.position[axis];
        if (Math.abs(distance) < 0.055) return;
        sim.step({ ...still, [axis]: Math.sign(distance) });
      }
      throw new Error(
        'Could not reach ' +
          axis +
          '=' +
          value +
          ' from ' +
          JSON.stringify(sim.view.player.position),
      );
    };
    const place = (
      equipment: 'wind-turbine' | 'extractor' | 'recycler' | 'basic-fabricator',
      column: number,
      row: number,
    ) => {
      command({ type: 'factory-place', equipment, cell: { column, row }, rotation: 0 });
      return sim.view.buildings.find((building) => building.buildingId === equipment)!.id;
    };
    const transferIn = (target: string, item: string, quantity: number) =>
      command({
        type: 'factory-transfer',
        target,
        buffer: 'input',
        direction: 'load',
        item,
        quantity,
      });
    const ticks = (count: number) => {
      for (let i = 0; i < count; i++) sim.step(still);
    };
    try {
      const wind = place('wind-turbine', 8, 8);
      walk('x', -0.75);
      const extractor = place('extractor', 5, 9);
      command({ type: 'factory-connect', from: wind, to: extractor });
      ticks(260);
      command({ type: 'factory-collect-output', target: extractor });
      assert((sim.view.inventory['scrap'] ?? 0) >= 24);
      command({ type: 'factory-configure', target: extractor, enabled: false, recipe: null });
      walk('x', 1);
      const recycler = place('recycler', 12, 11);
      command({ type: 'factory-connect', from: wind, to: recycler });
      transferIn(recycler, 'scrap', 24);
      ticks(520);
      command({ type: 'factory-collect-output', target: recycler });
      walk('z', 0.5);
      walk('x', 4.1);
      const fabricator = place('basic-fabricator', 15, 11);
      command({ type: 'factory-connect', from: wind, to: fabricator });
      command({
        type: 'factory-configure',
        target: fabricator,
        enabled: true,
        recipe: 'mechanical-part',
      });
      transferIn(fabricator, 'plate', 2);
      const saved = preparePlayerSave(sim.capture());
      const restored = new Simulation(map, { snapshot: saved });
      try {
        for (let i = 0; i < 500; i++) {
          sim.step(still);
          restored.step(still);
        }
        assert.deepEqual(restored.capture(), sim.capture());
        assert((sim.view.productionTotals['mechanical-part'] ?? 0) > 0);
      } finally {
        restored.dispose();
      }
      return {
        world: map.id,
        buildings: sim.view.buildings,
        totals: sim.view.productionTotals,
        savedTick: saved.resources.tick,
        continuationTicks: 500,
      };
    } finally {
      sim.dispose();
    }
  } finally {
    await modules.close();
  }
}

async function timings(checkout: string, cellSize: 1 | 2) {
  const modules = await server(checkout);
  try {
    const { validateFactoryPlacement } = (await modules.ssrLoadModule(
      '/src/simulation/factory-placement.ts',
    )) as typeof import('../src/simulation/factory-placement');
    const { Simulation } = (await modules.ssrLoadModule(
      '/src/simulation/ecs-runtime.ts',
    )) as typeof import('../src/simulation/ecs-runtime');
    const definition: WorldDefinition = {
      id: 'construction-preview-benchmark',
      version: 1,
      grid: { origin: { x: 0, z: 0 }, columns: 64, rows: 64, metresPerCell: 2 },
      terrain: Array<string>(64 * 64).fill('soil'),
      spawn: { x: 5, y: 0, z: 5 },
      blockers: [],
      deposits: [],
    };
    const indexModule =
      cellSize === 1
        ? ((await modules.ssrLoadModule(
            '/src/simulation/construction.ts',
          )) as typeof import('../src/simulation/construction'))
        : undefined;
    const measure = (work: (sample: number) => void) => {
      const values: number[] = [];
      for (let sample = 0; sample < 1000; sample++) {
        const start = performance.now();
        work(sample);
        if (sample >= 200) values.push(performance.now() - start);
      }
      values.sort((a, b) => a - b);
      return { p50Ms: values[400], p95Ms: values[760] };
    };
    const sim = new Simulation(definition);
    try {
      const movement = measure((sample) =>
        sim.step({ x: sample % 2 ? 1 : -1, z: 1, sprint: false }),
      );
      return {
        cellSize,
        movement,
        previews: [0, 50, 250, 1000].map((count) => {
          const buildings: BuildingView[] = Array.from({ length: count }, (_, i) => {
            const id = 'bench-' + i;
            const cell = {
              column: (Math.floor(i % 60) + 2) * (2 / cellSize),
              row: (Math.floor(i / 60) + 10) * (2 / cellSize),
            };
            return (
              indexModule?.makeBuilding(definition, id, 'basic-fabricator', cell, 0) ?? {
                id,
                cell,
                buildingId: 'basic-fabricator',
                rotation: 0,
                footprint: { width: 1, depth: 1 },
                position: { x: cell.column * 2 + 1, y: 0, z: cell.row * 2 + 1 },
              }
            );
          });
          const index = indexModule
            ? new indexModule.ConstructionIndex(definition, buildings)
            : undefined;
          const view: Pick<WorldView, 'player' | 'buildings' | 'deposits'> = {
            player: {
              position: { ...definition.spawn },
              moving: false,
              sprinting: false,
              facing: 0,
            },
            buildings,
            deposits: [],
          };
          const candidates = [
            { column: 6 / cellSize, row: 4 / cellSize },
            { column: 4 / cellSize, row: 6 / cellSize },
          ];
          return {
            buildings: count,
            ...measure((sample) => {
              assert(
                validateFactoryPlacement(
                  definition,
                  view,
                  'basic-fabricator',
                  candidates[sample % 2],
                  0,
                  index,
                ).valid,
              );
            }),
          };
        }),
      };
    } finally {
      sim.dispose();
    }
  } finally {
    await modules.close();
  }
}

const shippedLayout = await implementationCheck();
const oldGrid = baseline ? await timings(baseline, 2) : null;
const modularGrid = await timings(root, 1);
const report = { shippedLayout, oldGrid, modularGrid };
const output = path.join(root, 'tmp/grid-resizing/qualification.json');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
