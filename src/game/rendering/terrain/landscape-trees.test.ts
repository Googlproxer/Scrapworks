import { describe, expect, test } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Shaders/default.fragment';
import '@babylonjs/core/Shaders/default.vertex';
import { kaykitTree } from '../../../../art/world/kaykit-forest-v1/runtime/tree';
import type { Garden } from '../../../contracts/environment';
import type { WorldDefinition } from '../../../contracts/world';
import { treeCorridors } from '../../../core/tree-areas';
import { gardenAt, treeGrowth, treeSites, TRUNK_RADIUS_SHARE } from '../../../core/tree-sites';
import { raisedPatches } from '../../../testing/high-ground';
import { LandscapeTrees, treeObstructs } from './landscape-trees';

const world: WorldDefinition = {
  id: 'tree-fixture',
  version: 2,
  grid: { columns: 64, rows: 64, metresPerCell: 2, origin: { x: 0, z: 0 } },
  landscape: { defaultElevation: 6, elevationSpacing: 2, elevation: [], water: [] },
  terrain: [],
  deposits: [],
  blockers: [],
  spawn: { x: 4, z: 4, y: 6 },
};

/** The same ground with 64 m of open land around it. */
const lowland: WorldDefinition = {
  ...world,
  grid: { columns: 128, rows: 128, metresPerCell: 2, origin: { x: -64, z: -64 } },
};

/** Two patches from the origin eastwards, 21 m above everything else. */
const highland: WorldDefinition = {
  ...lowland,
  landscape: {
    ...lowland.landscape!,
    elevation: raisedPatches(27, [
      [1, 1],
      [2, 1],
    ]),
  },
};

test('tree sites respect corridors, slopes, water and chunk ownership with stable seeds', () => {
  const clear = treeSites(world, 0, 0);
  expect(clear.length).toBeGreaterThan(10);
  expect(treeSites(world, 0, 0)).toEqual(clear);
  const line = treeCorridors([
    [
      [0, clear[0].z * 100],
      [6400, clear[0].z * 100],
    ],
  ]);
  const sites = treeSites({ ...world, trees: { corridors: line } }, 0, 0);
  expect(sites.length).toBeLessThan(clear.length);
  expect(sites.every((t) => Math.abs(t.z - clear[0].z) >= 2 + t.radius)).toBe(true);
  expect(treeSites(world, 64, 0).every((t) => t.x >= 64)).toBe(true);
  expect(treeSites(highland, 0, 0)).toHaveLength(0);
  expect(
    treeSites(
      {
        ...world,
        landscape: {
          ...world.landscape!,
          water: [
            {
              id: 'lake',
              elevation: 6,
              runs: Array.from({ length: 32 }, (_, row) => ({ column: 0, row, length: 32 })),
            },
          ],
        },
      },
      0,
      0,
    ),
  ).toHaveLength(0);
  // The simulation cannot read the model, so its trunk colliders repeat this measurement.
  const base = kaykitTree.positions.flatMap((y, i, all) =>
    i % 3 === 1 && Math.abs(y) < 0.01 ? [Math.hypot(all[i - 1], all[i + 1])] : [],
  );
  expect(Math.max(...base) / kaykitTree.height).toBeCloseTo(TRUNK_RADIUS_SHARE, 2);
  expect(kaykitTree.indices.length / 3).toBe(336);
  expect(kaykitTree.colours.length).toBe((kaykitTree.positions.length / 3) * 4);
  expect(new Set(kaykitTree.colours.filter((_, i) => i % 4 === 0)).size).toBe(3);
});

describe('painted tree areas', () => {
  const paint = (definition: WorldDefinition, code: string) => {
    const { columns, rows } = definition.grid;
    const areas = { columns, rows, runs: `${columns * rows}${code}` };
    return { ...definition, trees: { areas } };
  };

  const sites = (definition: WorldDefinition, code: string) =>
    [
      [0, 0],
      [64, 0],
      [0, 64],
      [64, 64],
    ].flatMap(([x, z]) => treeSites(paint(definition, code), x, z));

  test('unpainted ground keeps its trees, forests add to them and paths thin them out', () => {
    const usual = sites(world, 'n');
    expect(treeSites(paint(world, 'n'), 0, 0)).toEqual(treeSites(world, 0, 0));
    const forest = sites(world, 'f');
    const path = sites(world, 'p');
    expect(sites(world, 'm')).toHaveLength(0);
    expect(forest.length).toBeGreaterThan(usual.length * 8);
    expect(forest).toEqual(expect.arrayContaining(usual));
    expect(path.length).toBeGreaterThan(0);
    expect(path.length).toBeLessThan(usual.length * 0.6);
    expect(usual).toEqual(expect.arrayContaining(path));
  });

  test('high ground is bare until it is painted, and steep ground stays bare', () => {
    const raised = (code: string) => treeSites(paint(highland, code), 0, 0).length;

    const level = treeSites(paint(lowland, 'f'), 0, 0).length;
    expect(raised('n')).toBe(0);
    // The cliff at its edges is too steep for trees.
    expect(raised('f')).toBeGreaterThan(level * 0.9);
    expect(raised('f')).toBeLessThanOrEqual(level);
    expect(raised('p')).toBeGreaterThan(0);
    const slope: WorldDefinition = {
      ...world,
      landscape: {
        ...world.landscape!,
        elevation: [
          {
            column: 0,
            row: 0,
            columns: 32,
            rows: 32,
            heights: Array.from({ length: 33 * 33 }, (_, i) => (i % 33) * 2),
          },
        ],
      },
    };
    expect(treeSites(paint(slope, 'f'), 0, 0)).toHaveLength(0);
  });

  test('a clearing ends exactly where its paint does, across patch seams', () => {
    // West half forest, then a 32 m meadow, on every row.
    const areas = { columns: 64, rows: 64, runs: '32f16m16f'.repeat(64) };
    const trees = [0, 64].flatMap((x) => treeSites({ ...world, trees: { areas } }, x, 0));
    expect(trees.some((t) => t.x < 64)).toBe(true);
    expect(trees.some((t) => t.x >= 96)).toBe(true);
    expect(trees.filter((t) => t.x >= 64 && t.x < 96)).toHaveLength(0);
  });

  test('rejects areas painted for another terrain size', () => {
    const areas = { columns: 8, rows: 8, runs: '64f' };
    expect(() => treeSites({ ...world, trees: { areas } }, 0, 0)).toThrow('64 × 64');
  });

  test('draws every tree of a forest that fills the visible patches', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      parent = new TransformNode('trees', scene);
    const wide = {
      ...world,
      grid: { ...world.grid, columns: 96, rows: 96 },
      trees: { areas: { columns: 96, rows: 96, runs: '9216f' } },
    };
    const layer = new LandscapeTrees(parent, wide);
    try {
      let count = 0;
      for (let column = 0; column < 3; column++)
        for (let row = 0; row < 3; row++) {
          const trees = layer.sites(column * 64, row * 64);
          count += trees.length;
          layer.update(`${column},${row}`, trees, () => 1, new Set());
        }
      layer.frame(undefined, { x: 0, y: 0, z: 0 }, 0);
      const mesh = scene.getMeshByName('landscape-trees') as Mesh;
      expect(count).toBeGreaterThan(9 * 8 * 8);
      expect(mesh.thinInstanceCount).toBeGreaterThan(count * 0.95);
    } finally {
      layer.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});

describe('gardens', () => {
  const garden: Garden = { id: 'garden:0', x: 32, z: 32, radius: 16 };

  type Point = Pick<Garden, 'x' | 'z'>;

  const fromCentre = (p: Point, { x, z }: Point = garden) => Math.hypot(p.x - x, p.z - z);

  test('a garden grows a grove on bare high ground, around an open ring', () => {
    expect(treeSites(highland, 0, 0, [])).toEqual([]);
    const grove = treeSites(highland, 0, 0, [garden]);
    expect(grove.length).toBeGreaterThan(15);
    expect(grove.length).toBeLessThan(60);
    expect(grove.every((tree) => tree.garden)).toBe(true);
    expect(Math.max(...grove.map((tree) => fromCentre(tree)))).toBeLessThanOrEqual(16);
    expect(Math.min(...grove.map((tree) => fromCentre(tree)))).toBeGreaterThanOrEqual(5);
    expect(treeSites(highland, 64, 0, [garden])).toEqual([]);
  });

  test('trees outside a garden are the ones that grew there before', () => {
    const outside = treeSites(world, 0, 0).filter((tree) => fromCentre(tree) > 16);
    const trees = treeSites(world, 0, 0, [garden]);
    expect(trees.filter((tree) => !tree.garden)).toEqual(outside);
    expect(trees.length).toBeGreaterThan(outside.length + 15);
  });

  test('meadows, corridors, water and slopes stay clear inside a garden', () => {
    const count = (definition: WorldDefinition) => treeSites(definition, 0, 0, [garden]).length;

    const areas = (code: string) => ({ columns: 128, rows: 128, runs: `16384${code}` });

    const open = count(highland);
    expect(count({ ...highland, trees: { areas: areas('m') } })).toBe(0);
    expect(count({ ...highland, trees: { areas: areas('f') } })).toBeGreaterThan(open);

    const corridors = [
      [
        { x: 0, z: 26 },
        { x: 64, z: 26 },
      ],
    ];
    const split = treeSites({ ...highland, trees: { corridors } }, 0, 0, [garden]);
    expect(split.length).toBeLessThan(open);
    expect(split.every((tree) => Math.abs(tree.z - 26) >= 2 + tree.radius)).toBe(true);

    const runs = Array.from({ length: 32 }, (_, row) => ({
      column: 32,
      row: row + 32,
      length: 32,
    }));
    const water = [{ id: 'lake', elevation: 27, runs }];
    expect(count({ ...highland, landscape: { ...highland.landscape!, water } })).toBe(0);

    const heights = Array.from({ length: 33 * 33 }, (_, i) => (i % 33) * 2);
    const elevation = [{ column: 1, row: 1, columns: 32, rows: 32, heights }];
    expect(count({ ...highland, landscape: { ...highland.landscape!, elevation } })).toBe(0);
  });

  test('a garden across a patch edge grows the same trees whichever patches hold it', () => {
    const edge = { ...garden, x: 64 };

    const trees = (left: number) => treeSites(highland, left, 0, [edge]);

    const order = (sites: ReturnType<typeof trees>) => sites.sort((a, b) => a.x - b.x || a.z - b.z);

    const both = order([...trees(0), ...trees(64)]);
    expect(both).toEqual(order(trees(32)));
    expect(both.some((tree) => tree.x < 64) && both.some((tree) => tree.x > 64)).toBe(true);
    for (const [i, a] of both.entries())
      for (const b of both.slice(i + 1)) expect(fromCentre(a, b)).toBeGreaterThan(1.5);
  });

  test('overlapping gardens keep both rings open and answer with the nearer one', () => {
    const second = { id: 'garden:1', x: 42, z: 32, radius: 16 };
    const trees = treeSites(highland, 0, 0, [garden, second]);
    for (const centre of [garden, second])
      expect(Math.min(...trees.map((tree) => fromCentre(tree, centre)))).toBeGreaterThanOrEqual(5);
    expect(gardenAt([garden, second], 36, 32)).toBe(garden);
    expect(gardenAt([garden, second], 38, 32)).toBe(second);
    expect(gardenAt([garden, second], 17, 32)).toBe(garden);
    expect(gardenAt([garden, second], 10, 32)).toBeUndefined();
  });

  test('garden trees start at half health and other trees near full health', () => {
    expect([0.5, 0.75, 1].map((health) => treeGrowth(health, true))).toEqual([0, 0.5, 1]);
    expect(treeGrowth(0.75)).toBe(0);
    expect(treeGrowth(0.95)).toBeCloseTo(0.5);
  });
});

test('trees that appear after loading on bare land are drawn with their own opacity', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const layer = new LandscapeTrees(new TransformNode('trees', scene), world);
  const mesh = scene.getMeshByName('landscape-trees') as Mesh;
  const [part] = mesh.subMeshes;

  const usesOpacity = () => {
    mesh.material!.isReadyForSubMesh(mesh, part, mesh.hasThinInstances);
    return (part.materialDefines as unknown as Record<string, unknown>)['INSTANCESCOLOR'];
  };

  try {
    // Loading prepares every material, before anything has grown.
    expect(usesOpacity()).toBe(false);
    const tree = { x: 10, z: 10, y: 6, height: 2.5, yaw: 0, radius: 1, opacity: 1 };
    layer.update('0,0', [tree], () => 1, new Set());
    layer.frame(undefined, world.spawn, 0);
    expect(usesOpacity()).toBe(true);
  } finally {
    layer.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test('only obstructing trees fade, clear on camera rotation and Free Cam, and regrow after dismantling', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    parent = new TransformNode('trees', scene);
  const layer = new LandscapeTrees(parent, world);
  const mesh = scene.getMeshByName('landscape-trees') as Mesh;
  const tree = { x: 10, z: 10, y: 6, height: 2.5, yaw: 0, radius: 1, opacity: 1 };
  const other = { ...tree, x: 16 };
  const camera = { x: 10, z: 18, y: 9 },
    player = { x: 10, z: 8, y: 6 };

  const update = (health: number, blocked = new Set<number>()) => {
    layer.update('0,0', [tree, other], () => health, blocked);
    layer.frame(camera, player, 0.2);
  };

  try {
    update(0.9);
    expect(mesh.isEnabled()).toBe(false);
    update(0.95);
    expect(mesh.thinInstanceCount).toBe(2);
    const half = mesh.getBoundingInfo().boundingBox.extendSize.y;
    update(1);
    expect(mesh.getBoundingInfo().boundingBox.extendSize.y).toBeCloseTo(half * 2);
    expect(mesh.isPickable).toBe(false);
    expect(tree.opacity).toBe(0.25);
    expect(other.opacity).toBe(1);
    expect(treeObstructs(tree, 1, { ...camera, y: 32 }, player)).toBe(false);
    layer.frame({ ...camera, x: 24, z: 8 }, player, 0.05);
    expect(tree.opacity).toBeCloseTo(0.5);
    layer.frame(undefined, player, 0.01);
    expect(tree.opacity).toBe(1);
    update(1, new Set([5 * 64 + 5]));
    expect(mesh.thinInstanceCount).toBe(1);
    update(1);
    expect(mesh.thinInstanceCount).toBe(2);
    update(0.7);
    expect(mesh.isEnabled()).toBe(false);
    layer.dispose();
    expect(mesh.isDisposed()).toBe(true);
    expect(scene.materials.length).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
