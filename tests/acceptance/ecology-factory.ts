/** Local-only Basin diagnostic. Technology and equipment are prepared, every litre and health point is simulated. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'vite';
import type { MachineKind } from '../../src/contracts/factory.ts';
import type { WorldDefinition } from '../../src/contracts/world.ts';
import { readJson } from '../../tools/shared.ts';

if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('Local ecology review only');
const world = await readJson<WorldDefinition>('dist/scrapworks/browser/scene/worlds/game.json');
const modules = await createServer({
  configFile: false,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  logLevel: 'error',
});
try {
  const { Simulation } = (await modules.ssrLoadModule(
    '/src/simulation/ecs-runtime.ts',
  )) as typeof import('../../src/simulation/ecs-runtime');
  const { rebuildPhysics } = (await modules.ssrLoadModule(
    '/tools/testing/rebuild-physics.ts',
  )) as typeof import('../../tools/testing/rebuild-physics');
  const { environmentCellFromAddress } = (await modules.ssrLoadModule(
    '/src/core/environment-grid.ts',
  )) as typeof import('../../src/core/environment-grid');
  const { preparePlayerSave } = (await modules.ssrLoadModule(
    '/src/simulation/player-save.ts',
  )) as typeof import('../../src/simulation/player-save');
  const { newMachine } = (await modules.ssrLoadModule(
    '/src/simulation/factory.ts',
  )) as typeof import('../../src/simulation/factory');
  const { makeBuilding } = (await modules.ssrLoadModule(
    '/src/simulation/construction.ts',
  )) as typeof import('../../src/simulation/construction');
  const { automaticFluidRoutes } = (await modules.ssrLoadModule(
    '/src/simulation/fluid-topology.ts',
  )) as typeof import('../../src/simulation/fluid-topology');
  const { openingCatalogue } = (await modules.ssrLoadModule(
    '/src/content/opening.ts',
  )) as typeof import('../../src/content/opening');
  const { createSave, decodeSave } = (await modules.ssrLoadModule(
    '/src/persistence/save-codec.ts',
  )) as typeof import('../../src/persistence/save-codec');
  const initial = new Simulation(world);
  const layout = initial.capture();
  initial.dispose();
  for (const tech of openingCatalogue(layout.contentVersion)!.technologies) {
    if (tech.id === 'coal-power' || tech.requires.includes('coal-power')) continue;
    layout.resources.research[tech.id] = {
      unlocked: true,
      work: tech.seconds,
      consumed: Object.fromEntries(tech.costs.map((c) => [c.item, c.quantity])),
    };
    for (const stock of tech.eligibility) layout.resources.productionTotals[stock.item] = 1000;
  }
  const player = layout.entities.find((e) => e.kind === 'player')!;
  player.transform!.position = { x: 3.5, y: 6, z: 5.5 };
  const place = (kind: MachineKind, column: number, row: number, turn: 0 | 1 = 0) => {
    const id = 'building-' + layout.resources.nextEntityId++;
    const building = makeBuilding(world, id, kind, { column: column + 246, row: row + 246 }, turn);
    layout.entities.push({
      id,
      kind: 'building',
      building,
      machine: newMachine(kind, id, null),
      transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
    });
    return building;
  };
  const battery = place('battery', 17, 10);
  const pump = place('water-pump', 22, 13, 1);
  const treatment = place('water-treatment', 18, 12);
  const greenhouse = place('greenhouse', 15, 14);
  const junction = place('pipe-junction', 19, 15);
  const wind = [place('wind-turbine', 17, 8, 1), place('wind-turbine', 20, 8, 1)];
  for (const target of [...wind, pump, treatment, greenhouse])
    layout.resources.factory!.connections.push({
      id: 'connection-' + layout.resources.nextEntityId++,
      from: battery.id,
      fromPort: 'power',
      to: target.id,
      toPort: 'power',
    });
  layout.resources.environment!.connections = automaticFluidRoutes([
    pump,
    treatment,
    junction,
    greenhouse,
  ]).map((link) => ({ ...link, id: 'fluid-' + layout.resources.nextEntityId++ }));
  rebuildPhysics(layout);
  const sim = new Simulation(world, { snapshot: preparePlayerSave(layout) });
  const still = { x: 0, z: 0, sprint: false };
  const outside = () => {
    const chunks = sim.view.factory!.environment!.landscapeHealth!.chunks;
    const beyond = [];
    for (const [chunk, slots] of Object.entries(chunks))
      for (const [slot, value] of Object.entries(slots ?? {})) {
        const { cell, source } = environmentCellFromAddress(chunk, slot);
        if (source) continue;
        const x = world.grid.origin.x + 4 * cell.column + 2,
          z = world.grid.origin.z + 4 * cell.row + 2;
        const distance = Math.hypot(x - greenhouse.position.x, z - greenhouse.position.z);
        if (distance > 12) beyond.push({ x, z, distance, value });
      }
    return beyond.sort((a, b) => b.value - a.value);
  };
  const timings: number[] = [];
  try {
    const out = 'tmp/ecology';
    await fs.mkdir(out, { recursive: true });
    for (let i = 0; i < 15000; i++) {
      const begin = performance.now();
      sim.step(still);
      timings.push(performance.now() - begin);
      if (i % 200 === 0 && (outside()[0]?.value ?? 0) >= 30) break;
    }
    const env = sim.view.factory!.environment!;
    const before = outside();
    console.log(
      'Greenhouse',
      greenhouse.position,
      'water',
      env.sources[0].consumed,
      'restored',
      env.landscapeHealth!.restoredArea,
      'outside',
      before[0],
    );
    assert(env.sources[0].consumed > 0 && !env.coalUsed && before[0]?.value >= 30);
    const capture = () =>
      createSave(
        preparePlayerSave(sim.capture()),
        'ecology-basin',
        'renewable',
        '2026-12-12T00:00:00.000Z',
      );
    await fs.writeFile(out + '/greenhouse.json', JSON.stringify(capture()));
    const result = sim.step(still, [{ type: 'factory-dismantle', target: greenhouse.id }]);
    assert(result.commandResults[0].accepted, JSON.stringify(result.commandResults));
    for (let i = 0; i < 246; i++) sim.step(still);
    const save = JSON.stringify(capture());
    const resumed = new Simulation(world, {
      snapshot: preparePlayerSave(decodeSave(JSON.parse(save)).world),
    });
    try {
      for (let i = 0; i < 1400; i++) {
        sim.step(still);
        resumed.step(still);
      }
      assert.deepEqual(sim.capture(), resumed.capture());
    } finally {
      resumed.dispose();
    }
    const after = outside();
    assert(after[0].value > before[0].value && after.every((s) => s.value <= 60));
    timings.sort((a, b) => a - b);
    const metrics = {
      ticks: timings.length,
      stepP95Ms: timings[Math.floor(timings.length * 0.95)],
      maxStepMs: timings.at(-1),
      saveBytes: Buffer.byteLength(save),
      waterLitres: env.sources[0].consumed,
      restoredArea: env.landscapeHealth!.restoredArea,
      before: before[0],
      after: after.find((p) => p.x === before[0].x && p.z === before[0].z),
      outsideCount: after.length,
      continuationSteps: 1400,
    };
    console.log(metrics);
    await fs.writeFile(out + '/factory.json', JSON.stringify(metrics, null, 2));
    await fs.writeFile(out + '/dismantled.json', JSON.stringify(capture()));
  } finally {
    sim.dispose();
  }
} finally {
  await modules.close();
}
