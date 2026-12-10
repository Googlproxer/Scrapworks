import assert from 'node:assert/strict';
import { test } from 'vitest';
import { compileMarkers, compileWorld } from './compile.ts';
import { fixtureMarkers } from './test-fixture.ts';
import type { FixtureMarker } from './compile.ts';
import { chunkSurface, terrainHeight } from '../../src/core/world-terrain.ts';

test('compiles the 512 m reclamation basin with grounded landmarks and a named lake', async () => {
  const definition = await compileWorld(new URL('../../assets/game.scene', import.meta.url));
  assert.deepEqual(definition.grid, {
    origin: { x: -256, z: -256 },
    columns: 256,
    rows: 256,
    metresPerCell: 2,
  });
  assert.equal(definition.version, 2);
  assert.deepEqual(definition.spawn, { x: 1, y: 6, z: 1 });
  assert.deepEqual(definition.terrain, []);
  assert.deepEqual(
    definition.landscape?.water.map(({ id, elevation }) => [id, elevation]),
    [['east-lake', 6.03]],
  );
  assert.ok(terrainHeight(definition, 11, 160) > 30);
  assert.ok(terrainHeight(definition, 48, 8) < 5);
  assert.equal(definition.deposits.length, 5);
  assert.equal(definition.deposits.filter((d) => d.kind === 'coal').length, 1);
  assert.equal(definition.bodies, undefined);
  assert.deepEqual(definition.deposits.find(({ id }) => id === 'scrap-deposit-1')?.collision, {
    shape: 'cylinder',
    radius: 0.25,
    height: 1.7,
  });
  for (const deposit of definition.deposits)
    assert.equal(
      deposit.position.y,
      terrainHeight(definition, deposit.position.x, deposit.position.z),
    );
  const west = chunkSurface(definition, { column: 4, row: 4 })!;
  const east = chunkSurface(definition, { column: 5, row: 4 })!;
  for (let row = 0; row < 33; row++)
    assert.equal(west.positions[(row * 33 + 32) * 3 + 1], east.positions[row * 33 * 3 + 1]);
  assert.deepEqual(JSON.parse(JSON.stringify(definition)), definition);
});

test('composes parent translations and quarter-turns once, including rotated footprints', () => {
  const nodes = fixtureMarkers();
  const blocker = nodes[3];
  blocker.position = [100, 0, 0];
  blocker.metadata.parentId = 'parent';
  blocker.metadata.scrapworks.footprint = { width: 2, depth: 1 };
  blocker.metadata.scrapworks.collision = { shape: 'box', width: 300, height: 150, depth: 100 };
  const definition = compileMarkers([
    ...nodes,
    {
      id: 'parent',
      position: [300, 0, 0],
      rotation: [0, Math.PI / 2, 0],
      scaling: [1, 1, 1],
    },
  ]);
  assert.deepEqual(definition.blockers[0].position, { x: 3, y: 0, z: -1 });
  assert.equal(definition.blockers[0].rotation, 1);
  assert.deepEqual(definition.blockers[0].collision, {
    shape: 'box',
    width: 3,
    height: 1.5,
    depth: 1,
  });
});

test('rejects invalid collision geometry before publishing a world', () => {
  for (const collision of [
    { shape: 'box', width: 0, height: 150, depth: 150 },
    { shape: 'box', width: 201, height: 150, depth: 150 },
    { shape: 'box', width: 150, height: Infinity, depth: 150 },
    { shape: 'cylinder', radius: -25, height: 170 },
    { shape: 'cylinder', radius: 101, height: 170 },
    { shape: 'cylinder', radius: NaN, height: 170 },
  ] as const) {
    const nodes = fixtureMarkers();
    nodes[3].metadata.scrapworks.collision = collision;
    assert.throws(() => compileMarkers(nodes), /collision|finite/);
  }
});

test('rejects bad IDs, versions, dimensions, alignment and overlapping or out-of-bounds footprints', () => {
  const mutations: ((nodes: FixtureMarker[]) => void)[] = [
    (nodes) => {
      nodes[3].metadata.scrapworks.id = 'scrap';
    },
    (nodes) => {
      nodes[0].metadata.scrapworks.version = 2;
    },
    (nodes) => {
      nodes[0].metadata.scrapworks.columns = -1;
    },
    (nodes) => {
      nodes[3].position[0] = NaN;
    },
    (nodes) => {
      nodes[3].position[0] = 301;
    },
    (nodes) => {
      nodes[3].position[0] = 1100;
    },
    (nodes) => {
      nodes[3].position = [900, 0, 900];
      nodes[3].metadata.scrapworks.footprint!.width = 2;
    },
    (nodes) => {
      nodes[3].position = nodes[2].position;
    },
    (nodes) => {
      nodes[1].position = nodes[3].position;
    },
  ];
  for (const mutate of mutations) {
    const nodes = fixtureMarkers();
    mutate(nodes);
    assert.throws(() => compileMarkers(nodes));
  }
});

test('rejects unsupported hierarchy scale, tilt, rotations, missing parents and cycles', () => {
  const mutations: ((nodes: FixtureMarker[]) => void)[] = [
    (nodes) => {
      nodes[3].scaling = [100, 100, 100];
    },
    (nodes) => {
      nodes[3].rotation = [0.2, 0, 0];
    },
    (nodes) => {
      nodes[3].rotation = [0, 0.2, 0];
    },
    (nodes) => {
      nodes[3].metadata.parentId = 'missing';
    },
    (nodes) => {
      nodes[3].metadata.parentId = 'blocker';
    },
  ];
  for (const mutate of mutations) {
    const nodes = fixtureMarkers();
    mutate(nodes);
    assert.throws(() => compileMarkers(nodes));
  }
});

test('does not execute attached presentation scripts and requires settings/spawn', () => {
  const nodes = fixtureMarkers();
  nodes[0].metadata.scripts = [{ key: 'does-not-exist.ts', enabled: true }];
  assert.equal(compileMarkers(nodes).version, 1);
  assert.throws(() => compileMarkers([]), /exactly one/);
  assert.throws(() => compileMarkers([...nodes, structuredClone(nodes[1])]), /exactly one/);
});
