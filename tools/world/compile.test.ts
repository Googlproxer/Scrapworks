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
  terrainWaterAt,
  waterAtTile,
  waterSurfaceAtTile,
} from '../../src/core/world-terrain.ts';

test('compiles the 1,024 m Terrain Lab basin with a grounded spawn and deposits', async () => {
  const definition = await compileWorld(new URL('../../assets/game.scene', import.meta.url));
  assert.deepEqual(definition.grid, {
    origin: { x: -512, z: -512 },
    columns: 512,
    rows: 512,
    metresPerCell: 2,
  });
  assert.equal(definition.id, 'release-basin');
  assert.equal(definition.version, 2);
  const { x, y, z } = definition.spawn;
  assert.equal(x, -230);
  assert.equal(z, -300);
  assert.equal(y, terrainHeight(definition, x, z));
  assert.equal(terrainWaterAt(definition, x, z), undefined);
  assert.deepEqual(definition.terrain, []);
  assert.ok(terrainHeight(definition, -400, -400) > 50);
  assert.equal(definition.bodies, undefined);
  assert.deepEqual(
    definition.deposits.map(({ id, kind, position, quantity }) => [
      id,
      kind,
      position.x,
      position.z,
      quantity,
    ]),
    [
      ['coal-1', 'coal', -83, -381, 500_000],
      ['coal-2', 'coal', -53, -381, 500_000],
      ['coal-3', 'coal', -83, -411, 500_000],
      ['coal-4', 'coal', 169, -311, 500_000],
      ['coal-5', 'coal', 169, -351, 500_000],
      ['copper-ore-1', 'copper-ore', -25, 21, 250_000],
      ['copper-ore-2', 'copper-ore', -57, 111, 250_000],
      ['iron-ore-1', 'iron-ore', -423, 83, 250_000],
      ['iron-ore-2', 'iron-ore', -405, -17, 250_000],
      ['lithium-salt-1', 'lithium-salt', 407, 43, 250_000],
      ['lithium-salt-2', 'lithium-salt', 393, -21, 250_000],
      ['scrap-1', 'scrap', -199, -331, 250_000],
      ['scrap-2', 'scrap', -211, -173, 250_000],
      ['scrap-3', 'scrap', -235, -295, 250_000],
      ['scrap-4', 'scrap', -387, 33, 50_000],
      ['scrap-5', 'scrap', -3, 49, 50_000],
      ['scrap-6', 'scrap', 289, 249, 50_000],
      ['silica-1', 'silica', 261, 331, 250_000],
      ['silica-2', 'silica', 367, 233, 250_000],
      ['tourmaline-1', 'tourmaline', -149, 355, 250_000],
      ['tourmaline-2', 'tourmaline', -211, 457, 250_000],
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

test('Terrain Lab lakes fill their basins with the outer water meshes hidden under the banks', async () => {
  const definition = await compileWorld(new URL('../../assets/game.scene', import.meta.url));
  const lakes = definition.landscape?.water;
  assert.ok(lakes);
  const expectedLakes = [
    { id: 'lake-1', elevation: 12.2, basin: { x: -95, z: -301 }, minimumDepth: 2 },
    { id: 'lake-2', elevation: 8.2, basin: { x: 297, z: -347 }, minimumDepth: 3 },
    { id: 'lake-3', elevation: 44, basin: { x: -333, z: 361 }, minimumDepth: 1 },
    { id: 'lake-4', elevation: 13, basin: { x: 351, z: 397 }, minimumDepth: 0.5 },
  ];
  assert.deepEqual(
    lakes.map(({ id, elevation }) => [id, elevation]),
    expectedLakes.map(({ id, elevation }) => [id, elevation]),
  );
  const { origin, metresPerCell: size } = definition.grid;

  const ground = (column: number, row: number) =>
    terrainHeight(definition, origin.x + column * size, origin.z + row * size);

  const neighbourOffsets = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [index, lake] of lakes.entries()) {
    assert.equal(lake.terrainShore, true);
    const { basin, minimumDepth } = expectedLakes[index];
    const water = terrainWaterAt(definition, basin.x, basin.z);
    assert.ok(water, `${lake.id} should fill its basin`);
    assert.equal(water.source, lake);
    assert.ok(water.depth > minimumDepth, `${lake.id} should have a deep basin`);

    let surfaceCrossesGameplayEdge = false;
    const minColumn = Math.min(...lake.runs.map(({ column }) => column));
    const maxColumn = Math.max(...lake.runs.map(({ column, length }) => column + length));
    const minRow = Math.min(...lake.runs.map(({ row }) => row));
    const maxRow = Math.max(...lake.runs.map(({ row }) => row + 1));
    for (let row = minRow - 1; row <= maxRow; row++) {
      for (let column = minColumn - 1; column <= maxColumn; column++) {
        if (waterSurfaceAtTile(definition, { column, row })?.source !== lake) continue;
        for (const [dx, dz] of neighbourOffsets) {
          const neighbour = { column: column + dx, row: row + dz };
          const edgeColumn = column + Math.max(0, dx);
          const edgeRow = row + Math.max(0, dz);
          const a = ground(edgeColumn, edgeRow);
          const b = ground(edgeColumn + Math.abs(dz), edgeRow + Math.abs(dx));
          if (waterSurfaceAtTile(definition, neighbour)?.source !== lake) {
            assert.ok(
              Math.min(a, b) > lake.elevation,
              `${lake.id}'s water mesh must end below the bank`,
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
    assert.ok(
      surfaceCrossesGameplayEdge,
      `${lake.id}'s visible shoreline should cross tile edges diagonally`,
    );
  }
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

test('painted trees and tree corridors on the settings node reach the world in metres', () => {
  const markers = fixtureMarkers();
  assert.equal(compileMarkers(markers).trees, undefined);
  const settings = markers.find(({ metadata }) => metadata.scrapworks.kind === 'WorldSettings')!;
  const { columns, rows, cellSizeCm } = settings.metadata.scrapworks;
  const across = (columns! * cellSizeCm!) / 200,
    down = (rows! * cellSizeCm!) / 200;
  const treeAreas = { columns: across, rows: down, runs: `${across * down}f` };
  const treeCorridorsCm = [
    [
      [-100, 250],
      [300, 250],
    ],
  ];
  Object.assign(settings.metadata, { treeAreas, treeCorridorsCm });
  assert.deepEqual(compileMarkers(markers).trees, {
    corridors: [
      [
        { x: -1, z: 2.5 },
        { x: 3, z: 2.5 },
      ],
    ],
    areas: treeAreas,
  });
  Object.assign(settings.metadata, { treeAreas: { ...treeAreas, rows: down + 1 } });
  assert.throws(() => compileMarkers(markers), /must cover/);
  Object.assign(settings.metadata, { treeAreas, treeCorridorsCm: [[[0, 0]]] });
  assert.throws(() => compileMarkers(markers), /Invalid tree corridor/);
});
