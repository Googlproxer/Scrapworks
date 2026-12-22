import { createServer } from 'vite';
import type { BuildingView, WorldDefinition, WorldView } from '../../src/contracts/world';

/**
 * Main-thread cost of the shipped entity views, using Babylon's NullEngine. It excludes GPU work
 * and driver calls, so real frames cost more. Usage: node tools/scale-lab/rendering.ts <belts>
 */
const count = Number(process.argv[2] ?? 1000);
const modules = await createServer({
  configFile: false,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  logLevel: 'error',
});
const load = <T>(path: string) => modules.ssrLoadModule(path) as Promise<T>;
const { EntityView } = await load<typeof import('../../src/game/views/entity-view')>('/src/game/views/entity-view.ts');
const { TransportViews } = await load<typeof import('../../src/game/views/transport-views')>('/src/game/views/transport-views.ts');
const { makeBuilding } = await load<typeof import('../../src/simulation/construction')>('/src/simulation/construction.ts');
const { NullEngine } = await load<typeof import('@babylonjs/core/Engines/nullEngine')>('@babylonjs/core/Engines/nullEngine');
const { Scene } = await load<typeof import('@babylonjs/core/scene')>('@babylonjs/core/scene');
const { FreeCamera } = await load<typeof import('@babylonjs/core/Cameras/freeCamera')>('@babylonjs/core/Cameras/freeCamera');
const { Vector3 } = await load<typeof import('@babylonjs/core/Maths/math.vector')>('@babylonjs/core/Maths/math.vector');
const { MeshBuilder } = await load<typeof import('@babylonjs/core/Meshes/meshBuilder')>('@babylonjs/core/Meshes/meshBuilder');
await load('@babylonjs/core/Meshes/thinInstanceMesh');

const side = 128;
const definition: WorldDefinition = {
  version: 1, id: 'render-lab', grid: { origin: { x: 0, z: 0 }, columns: side, rows: side, metresPerCell: 8 },
  terrain: Array<string>(side * side).fill('soil'), spawn: { x: 1, y: 0, z: 1 }, deposits: [], blockers: [],
};
const time = (run: () => void) => { const start = performance.now(); run(); return performance.now() - start; };
const median = (runs: number, run: () => void) => { const v = Array.from({ length: runs }, () => time(run)).sort((a, b) => a - b); return +v[runs >> 1].toFixed(2); };
const world = () => {
  const scene = new Scene(new NullEngine());
  const camera = new FreeCamera('camera', new Vector3(50000, 60000, -20000), scene);
  camera.setTarget(new Vector3(50000, 0, 30000));
  camera.maxZ = 1e6;
  return scene;
};
const buildings: BuildingView[] = Array.from({ length: count }, (_, i) =>
  makeBuilding(definition, `building-${i}`, 'conveyor', { column: 8 + (i % 900), row: 8 + Math.floor(i / 900) * 2 }, 1));
const scene = world();
const createMs = time(() => { for (const b of buildings) new EntityView(scene, b, true, definition, null); });
const transport = new TransportViews(scene);
const view = {
  stepSeconds: 0.05, buildings,
  factory: { transport: { connections: [], segments: buildings.map((b) => ({ id: b.id, turn: 'straight', filters: [null, null, null], units: [{ item: 'plate', lane: 0, progress: 2 }], status: 'moving' })) } },
} as unknown as WorldView;
const firstSyncMs = time(() => transport.sync(view));
const syncMs = median(5, () => transport.sync(view));
scene.render();
const frameMs = median(7, () => scene.render());

const thin = world();
const box = MeshBuilder.CreateBox('belt', { size: 90 }, thin);
const matrices = new Float32Array(1_000_000 * 16);
for (let i = 0; i < 1_000_000; i++) {
  matrices[i * 16] = matrices[i * 16 + 5] = matrices[i * 16 + 10] = matrices[i * 16 + 15] = 1;
  matrices[i * 16 + 12] = (i % 1000) * 100;
  matrices[i * 16 + 14] = Math.floor(i / 1000) * 100;
}
const uploadMs = time(() => box.thinInstanceSetBuffer('matrix', matrices, 16, true));
thin.render();
const thinFrameMs = median(9, () => thin.render());
console.log(JSON.stringify({ belts: count, meshes: scene.meshes.length, materials: scene.materials.length, active: scene.getActiveMeshes().length,
  createMs: Math.round(createMs), firstSyncMs: Math.round(firstSyncMs), syncMs, frameMs, thin: { instances: 1_000_000, uploadMs: Math.round(uploadMs), frameMs: thinFrameMs } }));
process.exit(0);
