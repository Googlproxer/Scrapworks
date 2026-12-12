import { expect, test } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { kaykitTree } from '../../../../art/world/kaykit-forest-v1/runtime/tree';
import type { WorldDefinition } from '../../../contracts/world';
import { LandscapeTrees, treeSites, treeCorridors, treeObstructs } from './landscape-trees';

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

test('tree sites respect corridors, slopes, water and chunk ownership with stable seeds', () => {
  const clear = treeSites(world, 0, 0, []);
  expect(clear.length).toBeGreaterThan(10);
  expect(treeSites(world, 0, 0, [])).toEqual(clear);
  const line = treeCorridors([
    [
      [0, clear[0].z * 100],
      [6400, clear[0].z * 100],
    ],
  ]);
  const sites = treeSites(world, 0, 0, line);
  expect(sites.length).toBeLessThan(clear.length);
  expect(sites.every((t) => Math.abs(t.z - clear[0].z) >= 2 + t.radius)).toBe(true);
  expect(treeSites(world, 64, 0, []).every((t) => t.x >= 64)).toBe(true);
  expect(
    treeSites({ ...world, landscape: { ...world.landscape!, defaultElevation: 27 } }, 0, 0, []),
  ).toHaveLength(0);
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
      [],
    ),
  ).toHaveLength(0);
  expect(kaykitTree.indices.length / 3).toBe(336);
  expect(kaykitTree.colours.length).toBe((kaykitTree.positions.length / 3) * 4);
  expect(new Set(kaykitTree.colours.filter((_, i) => i % 4 === 0)).size).toBe(3);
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
