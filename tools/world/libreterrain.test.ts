import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { test } from 'vitest';
import { authoredMapKey } from '../../src/core/authored-map.ts';
import { terrainHeight, terrainWaterAt, waterAtTile } from '../../src/core/world-terrain.ts';
import { loadAuthoringLayout } from './authoring-layout.ts';
import { compileWorld } from './compile.ts';
import { configureImportScene } from './configure-import-scene.ts';
import { convertLibreTerrain, loadLibreTerrainImport } from './libreterrain.ts';
import { assertTerrainSource, chunkElevation } from './terrain-source.ts';
import { fixtureMarkers } from './test-fixture.ts';
import { projectRoot } from '../scenes/inventory.ts';

const width = 35;
const height = 7;
const low = 20_000;
const high = 44_013;
const writeJson = (file: string, data: unknown) => fs.writeFile(file, JSON.stringify(data));

async function withExport(run: (root: string, profile: string) => Promise<void>) {
  const parent = await fs.realpath(path.join(projectRoot, 'tmp'));
  const root = await fs.mkdtemp(path.join(parent, 'terrain-import-'));
  try {
    const bed = new Uint16Array(width * height).fill(high);
    const mask = new Uint16Array(width * height);
    for (let z = 2; z <= 4; z++) {
      for (let x = 14; x <= 20; x++) {
        mask[z * width + x] = 65535;
        if (x <= 18) bed[z * width + x] = low;
      }
    }
    for (const [file, data] of [
      ['ground.png', bed],
      ['lake.png', mask],
    ] as const)
      await sharp(data, { raw: { width, height, channels: 1 } })
        .toColourspace('grey16')
        .png()
        .toFile(path.join(root, file));
    await writeJson(path.join(root, 'build.json'), {
      generator: 'LibreTerrain',
      app_version: '2026.2.0',
      resolution: [width, height],
      world_size_m: [(width - 1) * 2, (height - 1) * 2],
      cell_size_m: [2, 2],
      height_range_m: [-5, 15],
      orientation: 'row 0 = world Y 0, column 0 = world X 0',
      files: [
        {
          file: 'ground.png',
          node: 'terrain',
          port: 'height',
          data: 'heightfield',
          format: 'png16',
        },
        { file: 'lake.png', node: 'terrain', port: 'sea', data: 'mask', format: 'png16' },
      ],
    });
    const profile = path.join(root, 'profile.json');
    await writeJson(profile, {
      version: 1,
      manifest: 'build.json',
      height: { node: 'terrain', port: 'height' },
      heightOffsetM: 4,
      lakes: [{ id: 'fernwater', node: 'terrain', port: 'sea', levelM: 3 }],
    });
    await run(root, profile);
  } finally {
    const resolved = await fs.realpath(root);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith('terrain-import-'));
    await fs.rm(resolved, { recursive: true });
  }
}

test('converts a 16-bit export and compiles it through the saved scene markers', async () =>
  withExport(async (root, profile) => {
    const terrain = await convertLibreTerrain(profile);
    assert.deepEqual(await convertLibreTerrain(profile), terrain);
    assert.equal(terrain.landscape.elevation.length, 2);
    assert.equal(terrain.landscape.elevation[0].heights[0], -5 + (high / 65535) * 20 + 4);
    assert.equal(
      terrain.landscape.elevation[1].heights[0],
      terrain.landscape.elevation[0].heights[32],
    );
    assert.deepEqual(terrain.landscape.water, [
      {
        id: 'fernwater',
        elevation: 7,
        terrainShore: true,
        runs: [
          { column: 14, row: 2, length: 4 },
          { column: 14, row: 3, length: 4 },
        ],
      },
    ]);

    await fs.mkdir(path.join(root, 'nodes'));
    await fs.mkdir(path.join(root, 'terrain'));
    await writeJson(path.join(root, 'terrain/ground.json'), terrain);
    const [settings, spawn] = fixtureMarkers();
    const marker = settings.metadata.scrapworks;
    marker.columns = width - 1;
    marker.rows = height - 1;
    marker.terrainSource = 'terrain/ground.json';
    await writeJson(path.join(root, 'nodes/settings.json'), settings);
    spawn.position = [100, 0, -900];
    await writeJson(path.join(root, 'nodes/spawn.json'), spawn);
    const world = await compileWorld(root);
    assert.ok(world.landscape);
    assert.deepEqual(world.landscape, terrain.landscape);
    assert.equal(world.spawn.y, terrainHeight(world, 1, -9));
    assert.equal(
      waterAtTile(world, { row: 2, column: 19 }),
      undefined,
      'mask may extend onto dry ground',
    );
    assert.equal(terrainWaterAt(world, 19, -5)?.source.id, 'fernwater');
    assert.equal(terrainWaterAt(world, 19, -5)?.depth, 7 - (-5 + (low / 65535) * 20 + 4));

    spawn.position = [1900, 0, -500];
    await writeJson(path.join(root, 'nodes/spawn.json'), spawn);
    await assert.rejects(compileWorld(root), /PlayerSpawn must be on dry ground/);
    marker.columns = width - 2;
    await writeJson(path.join(root, 'nodes/settings.json'), settings);
    await assert.rejects(compileWorld(root), /dimensions must match WorldSettings/);
    marker.terrainSource = '../ground.json';
    await writeJson(path.join(root, 'nodes/settings.json'), settings);
    await assert.rejects(compileWorld(root), /relative JSON path within the scene/);
  }));

test('rejects incompatible export precision and source seams', async () =>
  withExport(async (root, profile) => {
    const terrain = await convertLibreTerrain(profile);
    const [first, second] = terrain.landscape.elevation;
    const broken = { ...second, heights: [second.heights[0] + 0.01, ...second.heights.slice(1)] };
    assert.throws(
      () =>
        assertTerrainSource({
          ...terrain,
          landscape: { ...terrain.landscape, elevation: [first, broken] },
        }),
      /east seam/,
    );

    await sharp(new Uint8Array(width * height), { raw: { width, height, channels: 1 } })
      .toColourspace('b-w')
      .png()
      .toFile(path.join(root, 'ground.png'));
    await assert.rejects(convertLibreTerrain(profile), /grayscale 16-bit PNG/);
  }));

test('configures a new scene layout with a backup, then keeps edited placement on rebake', async () =>
  withExport(async (root, profile) => {
    const steep = await convertLibreTerrain(profile);
    const source = {
      ...steep,
      landscape: {
        ...steep.landscape,
        elevation: chunkElevation(
          Array.from(
            { length: width * height },
            (_, i) => 7 - Math.max(0, (i % width) * 2 - 28) * 0.14,
          ),
          width - 1,
          height - 1,
          2,
        ),
      },
    };
    const scene = path.join(root, 'game.scene');
    const layout = path.join(root, 'layout');
    const options = { workDirectory: path.join(root, 'backups') };
    await fs.mkdir(path.join(scene, 'nodes'), { recursive: true });
    await fs.mkdir(path.join(scene, 'meshes'));
    await fs.mkdir(layout);
    const [oldSettings, spawn, , blocker] = fixtureMarkers();
    oldSettings.metadata.scrapworks.terrainSource = 'terrain/landscape.json';
    await writeJson(path.join(scene, 'nodes/world-settings.json'), oldSettings);
    await writeJson(path.join(scene, 'nodes/old-spawn.json'), spawn);
    const visual = path.join(scene, 'nodes/player-visual.json');
    const visualBytes =
      '{ "id": "player-visual", "metadata": { "scrapworksRole": "player-visual" }}';
    await fs.writeFile(visual, visualBytes);
    const mesh = path.join(scene, 'meshes/embedded.json');
    await writeJson(mesh, { meshes: [blocker], geometries: { positions: [0, 0, 0] } });
    const settings = structuredClone(oldSettings);
    settings.metadata.scrapworks.id = 'new-basin';
    await writeJson(path.join(layout, 'world-settings.json'), {
      ...settings,
      metadata: {
        ...settings.metadata,
        treeCorridorsCm: [
          [
            [100, -900],
            [300, -900],
          ],
        ],
      },
    });
    const spawnPath = path.join(layout, 'player-spawn.json');
    spawn.position = [1900, 0, -500];
    await writeJson(spawnPath, spawn);
    const original = await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8');
    await assert.rejects(
      configureImportScene(scene, layout, source, options),
      /PlayerSpawn must be on dry ground/,
    );
    assert.equal(
      await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8'),
      original,
    );

    spawn.position = [100, 0, -900];
    await writeJson(spawnPath, spawn);
    await assert.rejects(
      configureImportScene(scene, layout, steep, options),
      /No water source supports a pump and a return/,
    );
    assert.equal(
      await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8'),
      original,
    );
    const trial = await configureImportScene(scene, layout, source, { ...options, dryRun: true });
    assert.equal(trial.world.id, 'new-basin');
    assert.equal(trial.backup, undefined);
    await assert.rejects(fs.access(path.join(scene, 'terrain/landscape.json')));

    const applied = await configureImportScene(scene, layout, source, options);
    assert.ok(applied.backup);
    assert.deepEqual(await compileWorld(scene), applied.world);
    assert.deepEqual(applied.world.blockers, []);
    assert.equal(applied.world.grid.columns, width - 1);
    assert.equal(await fs.readFile(visual, 'utf8'), visualBytes);
    assert.deepEqual(JSON.parse(await fs.readFile(mesh, 'utf8')).geometries, {
      positions: [0, 0, 0],
    });
    assert.equal(
      await fs.readFile(path.join(applied.backup, 'previous/nodes/world-settings.json'), 'utf8'),
      original,
    );
    await assert.rejects(fs.access(path.join(scene, 'nodes/old-spawn.json')));
    const appliedSettings = JSON.parse(
      await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8'),
    );
    assert.equal(appliedSettings.id, applied.world.id);
    assert.deepEqual(appliedSettings.metadata.treeCorridorsCm, [
      [
        [100, -900],
        [300, -900],
      ],
    ]);

    const savedSpawn = path.join(scene, 'nodes/player-spawn.json');
    spawn.position = [300, 0, -900];
    await writeJson(savedSpawn, spawn);
    const rebake = await configureImportScene(scene, layout, source, options);
    assert.equal(rebake.rebake, true);
    assert.equal(rebake.changes, 0);
    assert.equal(rebake.world.spawn.x, 3);

    const layoutFile = path.join(root, 'authored.layout.json');
    await writeJson(layoutFile, {
      format: 'terrain-lab-layout',
      version: 1,
      worldId: 'new-basin',
      sizeM: [(width - 1) * 2, (height - 1) * 2],
      spawn: { id: 'painted-spawn', x: 9, z: 3 },
      deposits: [
        { id: 'painted-scrap', resource: 'scrap', x: 9, z: 7, quantity: 421 },
        { id: 'painted-lithium', resource: 'lithium-salt', x: 15, z: 7, quantity: 60 },
      ],
    });
    const authoredLayout = await loadAuthoringLayout(layoutFile, source);
    const unknownFile = path.join(root, 'unknown.layout.json');
    await writeJson(unknownFile, {
      format: 'terrain-lab-layout',
      version: 1,
      worldId: 'new-basin',
      sizeM: [(width - 1) * 2, (height - 1) * 2],
      spawn: { id: 'painted-spawn', x: 9, z: 3 },
      deposits: [{ id: 'painted-gold', resource: 'gold', x: 9, z: 7, quantity: 5 }],
    });
    await assert.rejects(loadAuthoringLayout(unknownFile, source), /supported resource/);
    const painted = await configureImportScene(scene, layout, source, {
      ...options,
      authoredLayout,
    });
    assert.equal(painted.rebake, true);
    assert.equal(painted.world.spawn.x, painted.world.grid.origin.x + 9);
    assert.equal(
      painted.world.deposits.find((deposit) => deposit.id === 'painted-scrap')?.quantity,
      421,
    );
    assert.equal(
      painted.world.deposits.find((deposit) => deposit.id === 'painted-lithium')?.kind,
      'lithium-salt',
    );
    assert.equal(await fs.readFile(visual, 'utf8'), visualBytes);
    assert.deepEqual(
      JSON.parse(await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8')).metadata
        .treeCorridorsCm,
      appliedSettings.metadata.treeCorridorsCm,
    );
    assert.equal(
      (await configureImportScene(scene, layout, source, { ...options, authoredLayout })).changes,
      0,
    );

    const areas = async () =>
      JSON.parse(await fs.readFile(path.join(scene, 'nodes/world-settings.json'), 'utf8')).metadata
        .treeAreas;
    const columns = width - 1;
    const rows = height - 1;
    const treeAreas = { columns, rows, runs: `3f${columns * rows - 3}n` };
    const layoutData = JSON.parse(await fs.readFile(layoutFile, 'utf8'));
    await writeJson(layoutFile, { ...layoutData, treeAreas: { ...treeAreas, runs: '3f' } });
    await assert.rejects(loadAuthoringLayout(layoutFile, source), /Tree areas must cover/);
    const importTrees = async (next: typeof treeAreas) => {
      await writeJson(layoutFile, { ...layoutData, treeAreas: next });
      return configureImportScene(scene, layout, source, {
        ...options,
        authoredLayout: await loadAuthoringLayout(layoutFile, source),
      });
    };
    const forest = await importTrees(treeAreas);
    assert.deepEqual(await areas(), treeAreas);
    assert.deepEqual(forest.world.trees?.areas, treeAreas);
    assert.equal(
      authoredMapKey(forest.world),
      authoredMapKey(painted.world),
      'painted trees keep existing saves valid',
    );
    await configureImportScene(scene, layout, source, { ...options, authoredLayout });
    assert.deepEqual(await areas(), treeAreas, 'an older layout keeps the painted areas');
    await importTrees({ ...treeAreas, runs: `${columns * rows}n` });
    assert.equal(await areas(), undefined);
  }));

test('builds two independently levelled lakes from layout pins on the final heightfield', async () =>
  withExport(async (root, profile) => {
    const samples = new Uint16Array(width * height).fill(60_000);
    for (const [column, sample] of [
      [2, 20_000],
      [5, 10_000],
      [12, 40_000],
    ]) {
      for (const row of [2, 3])
        samples.fill(sample, row * width + column, row * width + column + 2);
    }
    await sharp(samples, { raw: { width, height, channels: 1 } })
      .toColourspace('grey16')
      .png()
      .toFile(path.join(root, 'ground.png'));
    const layoutFile = path.join(root, 'water.layout.json');
    const layout = {
      format: 'terrain-lab-layout',
      version: 1,
      worldId: 'two-lakes',
      sizeM: [(width - 1) * 2, (height - 1) * 2],
      spawn: { id: 'spawn', x: 1, z: 1 },
      deposits: [],
      waterBodies: [
        { id: 'valley-lake', x: 5, z: 5, levelM: 2 },
        { id: 'hilltop-lake', x: 25, z: 5, levelM: 9 },
      ],
    };
    await writeJson(layoutFile, layout);
    const { source } = await loadLibreTerrainImport(profile, layoutFile);
    assert.deepEqual(source.landscape.water, [
      {
        id: 'valley-lake',
        elevation: 6,
        terrainShore: true,
        runs: [{ column: 2, row: 2, length: 1 }],
      },
      {
        id: 'hilltop-lake',
        elevation: 13,
        terrainShore: true,
        runs: [{ column: 12, row: 2, length: 1 }],
      },
    ]);

    layout.waterBodies[0].levelM = 0;
    await writeJson(layoutFile, layout);
    await assert.rejects(loadLibreTerrainImport(profile, layoutFile), /valley-lake pin is dry/);
    layout.waterBodies[0].levelM = 2;
    layout.waterBodies[1].x = 5;
    await writeJson(layoutFile, layout);
    await assert.rejects(
      loadLibreTerrainImport(profile, layoutFile),
      /valley-lake and hilltop-lake overlap/,
    );
  }));
