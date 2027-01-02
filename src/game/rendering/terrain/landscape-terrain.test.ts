import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Garden } from '../../../contracts/environment';
import type { WorldDefinition } from '../../../contracts/world';
import { raisedPatches } from '../../../testing/high-ground';
import { LandscapeTerrain } from './landscape-terrain';

/** Five patches of bare high ground in a row above a plain. Only a garden grows trees there. */
const world: WorldDefinition = {
  version: 2,
  id: 'garden-terrain',
  grid: { origin: { x: 0, z: -64 }, columns: 160, rows: 96, metresPerCell: 2 },
  landscape: {
    defaultElevation: 6,
    elevationSpacing: 2,
    elevation: raisedPatches(
      27,
      [0, 1, 2, 3, 4].map((column) => [column, 1]),
    ),
    water: [],
  },
  terrain: [],
  spawn: { x: 32, y: 27, z: 60 },
  deposits: [],
  blockers: [],
};
const garden: Garden = { id: 'garden:0', x: 32, z: 32, radius: 16 };
const near = { x: 32, y: 27, z: 32 };
const far = { x: 288, y: 27, z: 32 };
const clear: ReadonlySet<number> = new Set();

/** Every high patch at the same land health, above a barren plain. */
const land = (health: number) =>
  Object.fromEntries(
    Array.from({ length: 5 }, (_, column) => [
      `${column},1`,
      Object.fromEntries(Array.from({ length: 256 }, (_, slot) => [slot, health])),
    ]),
  );

const healthy = land(100);

let engine: NullEngine, scene: Scene, terrain: LandscapeTerrain;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  terrain = new LandscapeTerrain(new TransformNode('world', scene), world);
});
afterEach(() => {
  terrain.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});

/** Two patches of ground are built each update, so give all fifteen time to appear. */
const settle = (...input: Parameters<LandscapeTerrain['update']>) => {
  for (let i = 0; i < 9; i++) terrain.update(...input);
  terrain.trees.frame(undefined, near, 0);
};

const drawn = (name: string) =>
  scene.meshes
    .filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.name.startsWith(name))
    .reduce((count, mesh) => count + (mesh.isEnabled() ? mesh.thinInstanceCount : 0), 0);

const plants = () => ({ flowers: drawn('landscape-flowers'), trees: drawn('landscape-trees') });

const matrices = (name: string) =>
  [...(scene.getMeshByName(name) as Mesh).thinInstanceGetWorldMatrices()].map((matrix) => [
    ...matrix.asArray(),
  ]);

describe('gardens in the landscape', () => {
  test('a new garden grows flowers and trees in its own patch and leaves the others alone', () => {
    const second: Garden = { id: 'garden:1', x: 96, z: 32, radius: 16 };
    settle(near, healthy, clear, [second]);
    const other = scene.getMeshByName('landscape-flowers:1,1');
    const before = plants();
    expect(before.flowers).toBeGreaterThan(60);
    settle(near, healthy, clear, [second, garden]);
    expect(scene.getMeshByName('landscape-flowers:1,1')).toBe(other);
    expect(plants().flowers).toBeGreaterThan(before.flowers + 60);
    expect(plants().trees).toBeGreaterThan(before.trees + 15);
    settle(near, healthy, clear, []);
    expect(plants()).toEqual({ flowers: 0, trees: 0 });
  });

  test('a garden started out of sight is there when the player arrives', () => {
    settle(far, healthy, clear, []);
    settle(far, healthy, clear, [garden]);
    expect(plants()).toEqual({ flowers: 0, trees: 0 });
    settle(near, healthy, clear, [garden]);
    expect(plants().flowers).toBeGreaterThan(60);
    expect(plants().trees).toBeGreaterThan(15);
    settle(far, healthy, clear, [garden]);
    expect(plants()).toEqual({ flowers: 0, trees: 0 });
  });

  test('plants retreat with land health and the same ones return', () => {
    settle(near, healthy, clear, [garden]);
    const grown = plants();
    const places = matrices('landscape-flowers:0,1');
    settle(near, land(55), clear, [garden]);
    expect(plants().flowers).toBeGreaterThan(0);
    expect(plants().flowers).toBeLessThan(grown.flowers);
    settle(near, {}, clear, [garden]);
    expect(plants()).toEqual({ flowers: 0, trees: 0 });
    settle(near, healthy, clear, [garden]);
    expect(plants()).toEqual(grown);
    expect(matrices('landscape-flowers:0,1')).toEqual(places);
  });

  test('flowers make room for a building', () => {
    settle(near, healthy, clear, [garden]);
    const { flowers } = plants();
    const tiles = [46, 47, 48, 49].flatMap((row) =>
      [14, 15, 16, 17].map((column) => row * world.grid.columns + column),
    );
    settle(near, healthy, new Set(tiles), [garden]);
    expect(plants().flowers).toBeLessThan(flowers);
  });

  test('restored ground turns fully green inside a garden, near or far from the player', () => {
    /** Greenness at the garden's centre and outside it, in the same patch. */
    const greenness = () => {
      const ground = scene.getMeshByName('environment-cells:0,1')!;
      const positions = ground.getVerticesData(VertexBuffer.PositionKind)!;
      const colours = ground.getVerticesData(VertexBuffer.ColorKind)!;
      return [32, 56].map((x) => {
        const vertex = positions.findIndex(
          (value, i) => i % 3 === 0 && value === x * 100 && positions[i + 2] === 3200,
        );
        return colours[(vertex / 3) * 4];
      });
    };

    settle(far, healthy, clear, []);
    expect(greenness()).toEqual([1, 1]);
    settle(far, healthy, clear, [garden]);
    const [inside, outside] = greenness();
    expect(inside).toBeGreaterThan(1.5);
    expect(outside).toBe(1);
    settle(far, {}, clear, [garden]);
    expect(greenness()).toEqual([0, 0]);
  });

  test('grass on high ground grows as thickly as in a valley inside a garden', () => {
    settle(near, land(80), clear, []);
    const bare = drawn('landscape-scatter:0,1');
    settle(near, land(80), clear, [garden]);
    expect(drawn('landscape-scatter:0,1')).toBeGreaterThan(bare);
  });
});
