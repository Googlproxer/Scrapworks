import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import type { ObjectSave } from '../tests/support/object-save-fixture';
import type { SimulationSnapshot } from '../src/contracts/simulation';
import type { WorldDefinition } from '../src/contracts/world';
import type { EnvironmentalWork } from '../src/contracts/environment';

// Manual only. Profiles a detached earned save; never mutates its file or enters CI.
if (process.env['CI'] || process.env['GITHUB_ACTIONS'])
  throw new Error('Restoration profiling is local/manual only.');
const root = path.resolve(import.meta.dirname, '..');
const input = path.resolve(
  root,
  process.argv[2] ?? 'tmp/transport-browser/earned-restoration-final.json',
);
const output = path.resolve(root, process.argv[3] ?? 'tmp/restoration-bench/result.json');
const modules = await createServer({
  configFile: false,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false },
  logLevel: 'error',
});

const summary = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    medianMs: sorted[Math.floor(sorted.length * 0.5)],
    p95Ms: sorted[Math.floor(sorted.length * 0.95)],
    maxMs: sorted.at(-1),
  };
};

async function profileScales(): Promise<void> {
  const { LandscapeHealth } = (await modules.ssrLoadModule(
    '/src/simulation/landscape-health.ts',
  )) as typeof import('../src/simulation/landscape-health');
  const measurements = [];
  let previous: { visits: number; state: unknown } | undefined;
  for (const metres of [40, 256, 512, 1024, 2048]) {
    const definition: WorldDefinition = {
      id: 'restoration-scale',
      version: 2,
      grid: { origin: { x: -20, z: -20 }, metresPerCell: 2, columns: metres / 2, rows: metres / 2 },
      landscape: { defaultElevation: 2, elevationSpacing: 2, elevation: [], water: [] },
      terrain: [],
      spawn: { x: 0, y: 2, z: 0 },
      deposits: [],
      blockers: [],
    };
    const health = new LandscapeHealth(definition, {}, []);
    const work: EnvironmentalWork[] = [
      {
        id: 'greenhouse-a',
        kind: 'greenhouse',
        position: { x: -4, y: 2, z: -1 },
        positive: 160,
        negative: 0,
      },
      {
        id: 'greenhouse-b',
        kind: 'greenhouse',
        position: { x: 4, y: 2, z: 2 },
        positive: 160,
        negative: 0,
      },
      {
        id: 'coal',
        kind: 'coal-generator',
        position: { x: -1, y: 2, z: 0 },
        positive: 0,
        negative: 24,
      },
    ];
    let visits = 0;
    const timings = [],
      naturalTimings = [];
    let peakTargets = 0,
      peakVisits = 0;
    for (let second = 0; second < 700; second++) {
      const recovery = (second + 1) % 10 === 0;
      const before = visits;
      const begin = performance.now();
      const epoch = health.plan(work, {}, recovery);
      while (!epoch.next().done) visits++;
      const elapsed = performance.now() - begin;
      if (second >= 100) timings.push(elapsed);
      if (recovery) {
        peakTargets = Math.max(peakTargets, health.recovery.targets.length);
        naturalTimings.push(elapsed);
      }
      peakVisits = Math.max(peakVisits, visits - before);
    }
    // Remove every machine and allow all remaining edges to reach their cap.
    const frontierBefore = health.recovery.targets.length;
    let recoveryOnlyVisits = 0;
    for (let i = 0; i < 65; i++) {
      const epoch = health.plan([], {}, true);
      while (!epoch.next().done) recoveryOnlyVisits++;
    }
    assert(peakTargets > 0 && frontierBefore > 0 && recoveryOnlyVisits > 0);
    assert.equal(health.recovery.active, false);
    assert.equal(health.plan([], {}, true).next().done, true);
    visits += recoveryOnlyVisits;
    const state = health.publication(true, false).chunks;
    if (previous) assert.deepEqual({ visits, state }, previous);
    previous = { visits, state };
    measurements.push({
      metres,
      visits,
      milliseconds: summary(timings),
      naturalMilliseconds: summary(naturalTimings),
      peakTargets,
      peakVisits,
      recoveryOnlyVisits,
      sleepingVisits: 0,
      chunks: Object.keys(state).length,
      samples: Object.values(state).reduce(
        (count, chunk) => count + Object.keys(chunk ?? {}).length,
        0,
      ),
      sparseHealthBytes: Buffer.byteLength(JSON.stringify(state)),
    });
  }
  const result = {
    cpu: os.cpus()[0]?.model,
    industrialEpochs: 700,
    recoveryOnlyIntervals: 65,
    measurements,
  };
  const file = path.join(root, 'tmp/restoration-bench/scales.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}

try {
  if (process.argv.includes('--scales')) await profileScales();
  else await profileSavedWorld();
} finally {
  await modules.close();
}

async function profileSavedWorld(): Promise<void> {
  // A plain-object save, such as those written by the browser route and fixture scripts.
  const { world: stored } = JSON.parse(await fs.readFile(input, 'utf8')) as Pick<
    ObjectSave,
    'world'
  >;
  const { Simulation } = (await modules.ssrLoadModule(
    '/src/simulation/ecs-runtime.ts',
  )) as typeof import('../src/simulation/ecs-runtime');
  const { preparePlayerSave } = (await modules.ssrLoadModule(
    '/src/simulation/player-save.ts',
  )) as typeof import('../src/simulation/player-save');
  const world = preparePlayerSave({
      ...stored,
      physics: { ...stored.physics, bytes: Uint8Array.from(stored.physics.bytes) },
    }),
    frontierFixture = process.argv.includes('--frontier');
  if (frontierFixture) {
    assert(world.resources.environment);
    world.resources.environment.health.fill(0);
    if (world.resources.environment.landscapeHealth) {
      world.resources.environment.landscapeHealth = {};
      delete world.resources.environment.epoch;
    }
    world.resources.environment.completed = false;
    world.resources.environment.completedTick = null;
  }
  const sim = new Simulation(world.definition, { snapshot: world });
  try {
    const still = { x: 0, z: 0, sprint: false },
      watched = new Set(
        world.entities
          .filter((e) => e.machine?.utility)
          .slice(0, 4)
          .map((e) => e.id),
      );
    const step: number[] = [],
      publication: number[] = [];
    sim.publish(watched, true);
    for (let n = 0; n < 2500; n++) {
      let start = performance.now();
      sim.step(still);
      step.push(performance.now() - start);
      start = performance.now();
      sim.publish(watched);
      publication.push(performance.now() - start);
    }
    let start = performance.now();
    const saved = sim.capture(),
      captureMs = performance.now() - start;
    start = performance.now();
    const restored = new Simulation(saved.definition, { snapshot: preparePlayerSave(saved) }),
      rebuildMs = performance.now() - start;
    try {
      for (let n = 0; n < 1000; n++) {
        sim.step(still);
        restored.step(still);
      }
      assert.deepEqual(restored.capture(), sim.capture());
    } finally {
      restored.dispose();
    }
    const result = {
      date: '2026-11-09',
      frontierFixture,
      input: path.relative(root, input),
      node: process.version,
      cpu: os.cpus()[0]?.model,
      area:
        world.definition.grid.columns *
        world.definition.grid.rows *
        world.definition.grid.metresPerCell ** 2,
      machines: world.entities.filter((e) => e.machine).length,
      pipeConnections: world.resources.environment!.connections.length,
      samples: 2500,
      step: summary(step),
      publication: summary(publication),
      captureMs,
      rebuildMs,
      snapshotJsonBytes: Buffer.byteLength(JSON.stringify(saved)),
      continuationSteps: 1000,
      continuationIdentical: true,
      qualification:
        'Local Node/native compute and publication; not renderer FPS, human pacing or target-device acceptance. Never CI.',
    };
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    sim.dispose();
  }
}
