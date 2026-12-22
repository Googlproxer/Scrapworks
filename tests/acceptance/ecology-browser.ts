/** Local prepared Basin captures. Run after yarn build:prod:stats. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import type { EngineStore } from '@babylonjs/core/Engines/engineStore';
import type { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { WorldDefinition } from '../../src/contracts/world.ts';
import { terrainHeight } from '../../src/core/world-terrain.ts';
import { seedSave } from './manual-save.ts';
import { objectSaveFixture, type ObjectSave } from '../support/object-save-fixture.ts';
import { staticPreview } from '../../tools/portfolio/serve.ts';
import { readJson, type BuildMetadata } from '../../tools/shared.ts';

if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('Local ecology review only');
const root = path.resolve(import.meta.dirname, '../..');
const output = path.join(root, 'tmp/ecology');
const dist = path.join(root, 'dist/scrapworks');
await fs.mkdir(output, { recursive: true });
const world = await readJson<WorldDefinition>(path.join(dist, 'browser/scene/worlds/game.json'));
const stats = await readJson<BuildMetadata>(path.join(dist, 'browser-stats.json'));
const file = Object.entries(stats.outputs).find(([, entry]) =>
  Object.keys(entry.inputs ?? {}).some((input) =>
    input.replaceAll('\\', '/').endsWith('/Engines/engineStore.js'),
  ),
)?.[0];
assert(file);
const modules = await createServer({
  configFile: false,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  logLevel: 'error',
});
const server = staticPreview(path.join(dist, 'browser'));
const browser = await chromium.launch({ headless: true });
try {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const { Simulation } = (await modules.ssrLoadModule(
    '/src/simulation/ecs-runtime.ts',
  )) as typeof import('../../src/simulation/ecs-runtime');
  const { rebuildPhysics } = (await modules.ssrLoadModule(
    '/tools/testing/rebuild-physics.ts',
  )) as typeof import('../../tools/testing/rebuild-physics');
  const { environmentAddress, environmentAreas, environmentCell } = (await modules.ssrLoadModule(
    '/src/core/environment-grid.ts',
  )) as typeof import('../../src/core/environment-grid');
  const { preparePlayerSave } = (await modules.ssrLoadModule(
    '/src/simulation/player-save.ts',
  )) as typeof import('../../src/simulation/player-save');
  const first = new Simulation(world);
  const original = first.capture();
  first.dispose();
  const reports = [];
  const factory = process.argv.includes('--factory');
  async function* fixtures() {
    if (factory) {
      for (const id of ['greenhouse', 'dismantled']) {
        const save = await readJson<ObjectSave>(path.join(output, id + '.json'));
        yield { id, save, alpha: -2.1, name: id, health: undefined };
      }
      return;
    }
    for (const [name, x, z, alpha] of [
      ['valley', -11.5, 6.5, -1.9],
      ['bank', 42.5, -18.5, -2.15],
      ['ridge', 11, 160, 1.8],
    ] as const) {
      for (const health of [0, 30, 60, 100]) {
        if (process.argv.includes('--quick') && health !== 100) continue;
        const id = `${name}-${health}`;
        const snapshot = structuredClone(original);
        const player = snapshot.entities.find((e) => e.kind === 'player')!;
        player.transform!.position = { x, y: terrainHeight(world, x, z), z };
        rebuildPhysics(snapshot);
        const env = snapshot.resources.environment!;
        // Check backward compatibility in the real worker through the normal save UI.
        delete env.nextRecovery;
        delete env.suppressedLand;
        const centre = environmentCell(world, x, z);
        if (health)
          for (let dx = -12; dx <= 12; dx++)
            for (let dz = -12; dz <= 12; dz++) {
              const cell = { column: centre.column + dx, row: centre.row + dz };
              if (!environmentAreas(world, cell).has(undefined)) continue;
              const { chunk, slot } = environmentAddress(cell);
              (env.landscapeHealth![chunk] ??= {})[slot] = health;
            }
        const save = objectSaveFixture(
          preparePlayerSave(snapshot),
          'ecology-' + id,
          'preview-' + id,
        );
        yield { id, save, alpha, name, health };
      }
    }
  }
  for await (const { id, save, alpha, name, health } of fixtures()) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    try {
      await page.goto('http://127.0.0.1:' + address.port + '/', { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'New Game', exact: true }).waitFor();
      await seedSave(page, save);
      await page.reload();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await page.getByRole('button', { name: /Open field kit/ }).waitFor({ timeout: 60000 });
      await page.locator('app-loading-screen').waitFor({ state: 'hidden' });
      const result: {
        image: string;
        counts: Record<string, number>;
        frameMs: number;
        drawCalls: number;
        ready: boolean;
      } = await page.evaluate(
        async ({ file, alpha, factory, ridge }) => {
          const module: Record<string, unknown> = await import(
            new URL(file, document.baseURI).href
          );
          const store = Object.values(module).find(
            (v): v is typeof EngineStore =>
              typeof v === 'function' && 'LastCreatedEngine' in v && 'Instances' in v,
          );
          const engine = store!.LastCreatedEngine!;
          const scene = engine.scenes.find((s) => s.getMeshByName('landscape-trees'))!;
          const camera = scene.activeCamera as ArcRotateCamera;
          Object.assign(camera, {
            alpha,
            beta: factory ? 0.65 : ridge ? 0.84 : 1.07,
            radius: factory ? 2870 : 1820,
          });
          const frame = () =>
            new Promise<void>((resolve) => scene.onAfterRenderObservable.addOnce(() => resolve()));
          for (let i = 0; i < 42; i++) await frame();
          await scene.whenReadyAsync();
          const drawStart = engine._drawCalls.current;
          const begin = performance.now();
          for (let i = 0; i < 12; i++) await frame();
          const frameMs = (performance.now() - begin) / 12;
          const drawCalls = (engine._drawCalls.current - drawStart) / 12;
          const counts: Record<string, number> = {};
          for (const mesh of scene.meshes as Mesh[]) {
            const kind = mesh.metadata?.kind;
            if (mesh.metadata?.environmentScatter && mesh.isEnabled())
              counts[kind] = (counts[kind] ?? 0) + mesh.thinInstanceCount;
          }
          const image = await new Promise<string>((resolve) =>
            scene.onAfterRenderObservable.addOnce(() =>
              resolve(engine.getRenderingCanvas()!.toDataURL('image/png')),
            ),
          );
          return { image, counts, frameMs, drawCalls, ready: scene.isReady() };
        },
        { file, alpha, factory, ridge: name === 'ridge' },
      );
      const { image, ...metrics } = result;
      await fs.writeFile(
        path.join(output, id + '.png'),
        Buffer.from(image.split(',')[1], 'base64'),
      );
      console.log(id, metrics);
      assert.deepEqual(errors, []);
      assert(metrics.ready);
      if (health === 0) assert.equal(metrics.counts.grass ?? 0, 0);
      if (health !== undefined && health < 100) assert.equal(metrics.counts.tree ?? 0, 0);
      if (factory) assert(metrics.counts.grass > 0);
      if (name === 'valley' && health === 100) assert(metrics.counts.tree > 0);
      reports.push({ id, ...metrics });
    } catch (error) {
      console.error(id, errors, await page.locator('body').innerText());
      throw error;
    } finally {
      await page.close();
    }
  }
  await fs.writeFile(
    path.join(
      output,
      factory
        ? 'factory-views.json'
        : process.argv.includes('--quick')
          ? 'quick.json'
          : 'report.json',
    ),
    JSON.stringify(reports, null, 2),
  );
} finally {
  await browser.close();
  await modules.close();
  server.close();
}
