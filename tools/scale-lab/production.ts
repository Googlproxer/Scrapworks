import { createServer } from 'vite';
import type { EntityData } from '../../src/contracts/simulation';
import type { WorldDefinition } from '../../src/contracts/world';

/**
 * Scaling probe for the shipped simulation. Each lane is: storage of plate, belts, fabricator,
 * belts, storage. Networks hold four lanes and one turbine. Manual only.
 * Usage: node tools/scale-lab/production.ts <entities> [ticks] [--belts-only]
 */
const target = Number(process.argv[2] ?? 1000);
const ticks = Number(process.argv[3] ?? 60);
const beltsOnly = process.argv.includes('--belts-only');
const modules = await createServer({
  configFile: false,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  logLevel: 'error',
});
const load = <T>(path: string) => modules.ssrLoadModule(path) as Promise<T>;
const { Simulation } = await load<typeof import('../../src/simulation/ecs-runtime')>('/src/simulation/ecs-runtime.ts');
const { makeBuilding } = await load<typeof import('../../src/simulation/construction')>('/src/simulation/construction.ts');
const { newMachine } = await load<typeof import('../../src/simulation/factory')>('/src/simulation/factory.ts');
const { openingCatalogue } = await load<typeof import('../../src/content/opening')>('/src/content/opening.ts');
const { PresentationCache } = await load<typeof import('../../src/session/presentation-cache')>('/src/session/presentation-cache.ts');
const { rebuildPhysics } = await load<typeof import('../testing/rebuild-physics')>('/tools/testing/rebuild-physics.ts');

// Large terrain cells keep per-cell land state out of the measurement.
const size = 128, metres = 8, side = size * metres;
const definition: WorldDefinition = {
  version: 1,
  id: 'scale-lab',
  grid: { origin: { x: 0, z: 0 }, columns: size, rows: size, metresPerCell: metres },
  terrain: Array<string>(size * size).fill('soil'),
  spawn: { x: 1, y: 0, z: 1 },
  deposits: [],
  blockers: [],
};
const seed = new Simulation(definition);
const snapshot = seed.capture();
seed.dispose();
const catalogue = openingCatalogue(snapshot.contentVersion)!;
for (const t of catalogue.technologies)
  snapshot.resources.research[t.id] = {
    unlocked: true,
    work: t.seconds,
    consumed: Object.fromEntries(t.costs.map((c) => [c.item, c.quantity])),
  };
let next = 1;
const counts: Record<string, number> = {};
const place = (kind: Parameters<typeof makeBuilding>[2], column: number, row: number): EntityData => {
  const id = `building-${next++}`;
  const building = makeBuilding(definition, id, kind, { column, row }, 1);
  const entity: EntityData = {
    id,
    kind: 'building',
    transform: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
    building,
    ...(kind === 'conveyor'
      ? { transport: { turn: 'straight', filters: [null, null, null], units: [], status: 'idle' } }
      : { machine: newMachine(kind as never, id, null) }),
  };
  snapshot.entities.push(entity);
  counts[kind] = (counts[kind] ?? 0) + 1;
  return entity;
};
const RUN = 10;
const width = 36;
let lane = 0;
const PER_NET = Number(process.env['PER_NET'] ?? 4);
let fabs: string[] = [];
let built = 0;
while (built < target) {
  const perColumn = Math.floor((side - 16) / 16) * 4;
  const column = 8 + Math.floor(lane / perColumn) * width;
  const row = 8 + (lane % perColumn) * 4;
  if (column + width > side) throw new Error('Map full');
  if (beltsOnly) {
    for (let i = 0; i < 30; i++) {
      const belt = place('conveyor', column + i, row);
      if (i % 3 === 0) belt.transport!.units.push({ item: 'plate', lane: 0, progress: 2 });
    }
  } else {
    const source = place('item-storage', column, row);
    source.machine!.input.slots = source.machine!.input.slots.map(() => ({ item: 'plate', quantity: 100 }));
    for (let i = 0; i < RUN; i++) place('conveyor', column + 2 + i, row);
    const fab = place('basic-fabricator', column + 2 + RUN, row);
    fab.machine!.recipe = 'mechanical-part';
    fabs.push(fab.id);
    for (let i = 0; i < RUN; i++) place('conveyor', column + 4 + RUN + i, row);
    place('item-storage', column + 4 + RUN * 2, row);
    if (fabs.length === PER_NET) {
      const turbine = place('wind-turbine', column + 2 + RUN, row + 2);
      for (const [i, id] of fabs.entries())
        snapshot.resources.factory!.connections.push({
          id: `connection-${next++}`, from: fabs[i + 1] ?? turbine.id, fromPort: 'power', to: id, toPort: 'power',
        });
      fabs = [];
    }
  }
  lane++;
  built = snapshot.entities.length;
}
snapshot.resources.nextEntityId = next + 10;
const time = <T>(run: () => T): [T, number] => {
  const start = performance.now();
  const value = run();
  return [value, performance.now() - start];
};
const [, physicsMs] = time(() => rebuildPhysics(snapshot));
const [sim, buildMs] = time(() => new Simulation(definition, { snapshot }));
const cache = new PresentationCache();
if (process.env['PARITY']) {
  // Compare with parity.ts, which reports made and delivered totals at the same ticks.
  let at = 0;
  const lab = new Simulation(definition, { snapshot });
  for (const stop of process.env['PARITY'].split(',').map(Number)) {
    for (; at < stop; at++) lab.step({ x: 0, z: 0, sprint: false });
    const c = lab.capture();
    const parts = c.entities.filter((e) => e.building?.buildingId === 'item-storage')
      .flatMap((e) => e.machine!.input.slots).reduce((n, x) => n + (x?.item === 'mechanical-part' ? x.quantity : 0), 0);
    console.log(JSON.stringify({ tick: stop, production: [c.resources.productionTotals['mechanical-part'] ?? 0, parts] }));
  }
  process.exit(0);
}
const warm = Number(process.env['WARM'] ?? 0);
const watched = new Set<string>();
for (let i = 0; i < warm; i++) sim.step({ x: 0, z: 0, sprint: false });
const step: number[] = [], publish: number[] = [], clone: number[] = [], apply: number[] = [];
cache.apply(sim.publish(watched, true), 1);
for (let i = 0; i < ticks; i++) {
  const [, s] = time(() => sim.step({ x: 0, z: 0, sprint: false }));
  const [packet, p] = time(() => sim.publish(watched));
  const [copy, c] = time(() => structuredClone(packet));
  const [, a] = time(() => cache.apply(copy, 1));
  if (i < Math.min(10, ticks / 3)) continue;
  step.push(s); publish.push(p); clone.push(c); apply.push(a);
}
const median = (v: number[]) => +[...v].sort((a, b) => a - b)[Math.floor(v.length / 2)].toFixed(2);
const heap = process.memoryUsage();
const [capture, captureMs] = time(() => sim.capture());
const links = capture.resources.factory!.transport!.connections.length;
const moving = capture.entities.reduce((n, e) => n + (e.transport?.units.length ?? 0), 0);
const states: Record<string, number> = {};
for (const e of capture.entities) { const k = e.transport?.status ?? e.machine?.status; if (k) states[k] = (states[k] ?? 0) + 1; }
const collision = time(() => (sim as unknown as { rebuildCollision(): void }).rebuildCollision())[1];
let entries = 0;
const pending: unknown[] = [capture];
while (pending.length) {
  const value = pending.pop();
  entries++;
  if (value && typeof value === 'object') for (const child of Object.values(value)) if (typeof value !== 'object' || !Array.isArray(value) || value.length < 1e5) pending.push(child);
}
const { assertSaveData } = await load<typeof import('../../src/persistence/save-codec')>('/src/persistence/save-codec.ts');
let save = 'accepted';
try { assertSaveData({ world: capture }); } catch (error) { save = (error as Error).message; }
const jsonMB = +(JSON.stringify(capture).length / 1e6).toFixed(1);
console.log(JSON.stringify({
  entities: built, counts, links, moving, states,
  made: capture.resources.productionTotals, stepMs: median(step), publishMs: median(publish),
  cloneMs: median(clone), applyMs: median(apply), physicsMs: Math.round(physicsMs), buildMs: Math.round(buildMs),
  captureMs: Math.round(captureMs), collisionMs: Math.round(collision), entries, save, jsonMB, heapMB: Math.round((heap.heapUsed + heap.external) / 1e6),
}));
sim.dispose();
await modules.close();
process.exit(0);
