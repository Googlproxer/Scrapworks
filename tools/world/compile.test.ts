import assert from 'node:assert/strict';
import { test } from 'vitest';
import { compileMarkers, compileWorld } from './compile.ts';
import { fixtureMarkers } from './test-fixture.ts';
import type { FixtureMarker } from './compile.ts';
import { DEPOSIT_COLLISION_CM, layoutMarkers } from './authoring-layout.ts';
import { cellCenter, constructionGrid, depositCell } from '../../src/core/world-grid.ts';
import {
  chunkSurface,
  terrainHeight,
  waterAtTile,
  waterSurfaceAtTile,
} from '../../src/core/world-terrain.ts';

test('compiles the 256 m Fernwater Basin with a grounded spawn and deposits', async () => {
  const definition = await compileWorld(new URL('../../assets/game.scene', import.meta.url));
  assert.deepEqual(definition.grid, {
    origin: { x: -128, z: -128 },
    columns: 128,
    rows: 128,
    metresPerCell: 2,
  });
  assert.equal(definition.id, 'fernwater-basin-v1');
  assert.equal(definition.version, 2);
  const { x, y, z } = definition.spawn;
  assert.equal(x, -27);
  assert.equal(z, -95);
  assert.equal(y, terrainHeight(definition, x, z));
  assert.deepEqual(definition.terrain, []);
  assert.ok(terrainHeight(definition, 85, -8) > 30);
  assert.equal(definition.bodies, undefined);
  assert.deepEqual(
    definition.deposits.map(({ id, kind, position }) => [id, kind, position.x, position.z]),
    [
      ['fernwater-meadow-coal', 'coal', 21, -89],
      ['fernwater-meadow-scrap', 'scrap', -39, -83],
    ],
  );
  for (const deposit of definition.deposits) {
    const centre = cellCenter(
      constructionGrid(definition.grid),
      depositCell(definition.grid, deposit)!,
    );
    assert.equal(deposit.position.y, terrainHeight(definition, centre.x, centre.z));
    // Collision follows the slim deposit mesh, not the whole 2 m extractor tile.
    assert.deepEqual(deposit.collision, { shape: 'cylinder', radius: 0.25, height: 1.7 });
  }
  const west = chunkSurface(definition, { column: 1, row: 2 });
  const east = chunkSurface(definition, { column: 2, row: 2 });
  assert.ok(west && east, 'expected neighbouring terrain chunks through the basin');
  for (let row = 0; row < 33; row++)
    assert.equal(west.positions[(row * 33 + 32) * 3 + 1], east.positions[row * 33 * 3 + 1]);
  assert.deepEqual(JSON.parse(JSON.stringify(definition)), definition);
});

test('a deposit on gentle relief uses its construction centre height without changing the terrain', () => {
  const nodes = fixtureMarkers();
  nodes[0].metadata.scrapworks.defaultElevationCm = 600;
  const hill: FixtureMarker = {
    position: [-600, 40, 100],
    metadata: {
      scrapworks: { version: 1, id: 'hill', kind: 'TerrainRelief', radiusCm: [600, 600] },
    },
  };
  const terrain = compileMarkers([...nodes.filter((node) => node !== nodes[2]), hill]);
  const occupied = compileMarkers([...nodes, hill]);
  assert.deepEqual(occupied.landscape, terrain.landscape);
  const [deposit] = occupied.deposits;
  assert.equal(deposit.position.y, terrainHeight(terrain, -2.5, 1.5));
  assert.notEqual(deposit.position.y, terrainHeight(terrain, -3, 1));
});

test('converts authored deposit collision dimensions to metres', () => {
  const nodes = fixtureMarkers();
  nodes[2].metadata.scrapworks.collision = { shape: 'cylinder', radius: 25, height: 170 };
  const [deposit] = compileMarkers(nodes).deposits;
  assert.deepEqual(deposit.collision, { shape: 'cylinder', radius: 0.25, height: 1.7 });
});

test('deposit clearance must stay inside the map and off slopes and water even beyond the footprint', () => {
  const nodes = fixtureMarkers();
  nodes[0].metadata.scrapworks.defaultElevationCm = 600;
  const bank: FixtureMarker = {
    position: [-600, 600, 100],
    metadata: {
      scrapworks: { version: 1, id: 'bank', kind: 'TerrainRelief', radiusCm: [150, 150] },
    },
  };
  assert.throws(() => compileMarkers([...nodes, bank]), /Deposit scrap .*no steeper than 10°/);
  const pond: FixtureMarker = {
    position: [0, 600, 0],
    metadata: {
      scrapworks: {
        version: 1,
        id: 'pond',
        kind: 'WaterOutline',
        outlineCm: [
          [-200, 0],
          [0, 0],
          [0, 200],
          [-200, 200],
        ],
      },
    },
  };
  assert.throws(() => compileMarkers([...nodes, pond]), /Deposit scrap .*dry ground/);
  nodes[2].position[0] = -900;
  assert.throws(() => compileMarkers(nodes), /Deposit scrap .*clearance inside the world/);
});

test('Fernwater Lake fills its depression with the outer water mesh hidden under the bank', async () => {
  const definition = await compileWorld(new URL('../../assets/game.scene', import.meta.url));
  const lakes = definition.landscape?.water;
  assert.ok(lakes);
  assert.deepEqual(
    lakes.map(({ id, elevation }) => [id, elevation]),
    [['fernwater-lake', 8.8]],
  );
  const [lake] = lakes;
  const { origin, metresPerCell: size } = definition.grid;
  const ground = (column: number, row: number) =>
    terrainHeight(definition, origin.x + column * size, origin.z + row * size);
  assert.equal(lake.terrainShore, true);
  let surfaceCrossesGameplayEdge = false;
  const minColumn = Math.min(...lake.runs.map(({ column }) => column));
  const maxColumn = Math.max(...lake.runs.map(({ column, length }) => column + length));
  const minRow = Math.min(...lake.runs.map(({ row }) => row));
  const maxRow = Math.max(...lake.runs.map(({ row }) => row + 1));
  for (let row = minRow - 1; row <= maxRow; row++) {
    for (let column = minColumn - 1; column <= maxColumn; column++) {
      if (waterSurfaceAtTile(definition, { column, row })?.source !== lake) continue;
      for (const [dx, dz] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const neighbour = { column: column + dx, row: row + dz };
        const edgeColumn = column + Math.max(0, dx),
          edgeRow = row + Math.max(0, dz);
        const a = ground(edgeColumn, edgeRow);
        const b = ground(edgeColumn + Math.abs(dz), edgeRow + Math.abs(dx));
        if (waterSurfaceAtTile(definition, neighbour)?.source !== lake) {
          assert.ok(
            Math.min(a, b) > lake.elevation,
            'the actual end of the water mesh must remain below the bank',
          );
        }
        if (
          waterAtTile(definition, { column, row }) === lake &&
          !waterAtTile(definition, neighbour) &&
          Math.min(a, b) < lake.elevation &&
          Math.max(a, b) > lake.elevation
        )
          surfaceCrossesGameplayEdge = true;
      }
    }
  }
  assert.ok(surfaceCrossesGameplayEdge, 'the visible shoreline should cross tile edges diagonally');
  assert.ok(terrainHeight(definition, -23, 23) < lake.elevation - 4, 'the lake has a deep basin');
  assert.ok(terrainHeight(definition, 16, 4) < lake.elevation, 'the east side is submerged');
  assert.ok(
    terrainHeight(definition, 42, -20) > lake.elevation,
    'the southeast bank rises above the lake',
  );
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

test('imported layout deposits carry collision matching the deposit mesh', () => {
  const markers = layoutMarkers(
    {
      worldId: 'layout',
      sizeM: [64, 64],
      spawn: { id: 'spawn', x: 5, z: 5 },
      deposits: [{ id: 'scrap', resource: 'scrap', quantity: 100, x: 11, z: 11 }],
    },
    [0, 0, 0],
  );
  assert.deepEqual(markers[1].marker, {
    version: 1,
    id: 'scrap',
    kind: 'Deposit',
    resource: 'scrap',
    quantity: 100,
    footprint: { width: 2, depth: 2 },
    collision: DEPOSIT_COLLISION_CM,
  });
});
