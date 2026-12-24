import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Garden } from '@contracts/environment';
import type { WorldDefinition } from '@contracts/world';
import { scatterFits } from '@core/terrain-scatter';
import { terrainHeight } from '@core/world-terrain';
import { SCENE_UNITS_PER_METRE as units } from '@core/world-grid';
import { flowerGeometry } from './flower-geometry';
import { showInstances } from './show-instances';
import {
  createGardenFlowers,
  FLOWER_RADIUS,
  type FlowerCandidate,
  type PatchBounds,
} from './terrain-layout';

interface Bed {
  readonly mesh: Mesh;
  readonly flowers: readonly (FlowerCandidate & { readonly y: number })[];
  readonly matrices: Float32Array;
  readonly tints: Float32Array;
}

/** The flowers of the nearby patches, one mesh for each patch that has a garden in it. */
export class LandscapeFlowers {
  private readonly beds = new Map<string, Bed>();

  public constructor(
    private readonly world: WorldDefinition,
    private readonly material: StandardMaterial,
  ) {}

  /** Lay out a patch again for the gardens that reach it now. */
  public plant(key: string, parent: Mesh, bounds: PatchBounds, gardens: readonly Garden[]): void {
    this.remove(key);
    const flowers = createGardenFlowers(this.world, bounds, gardens).map((flower) => ({
      ...flower,
      y: terrainHeight(this.world, flower.x, flower.z),
    }));
    if (!flowers.length) return;
    const mesh = new Mesh(`landscape-flowers:${key}`, parent.getScene());
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.metadata = { environmentScatter: true, kind: 'flower' };
    mesh.material = this.material;
    const { positions, indices, normals, colours } = flowerGeometry();
    const data = new VertexData();
    data.positions = positions.map((value) => value * units);
    data.indices = indices;
    data.normals = normals;
    data.colors = colours;
    data.applyToMesh(mesh);
    const matrices = new Float32Array(flowers.length * 16),
      tints = new Float32Array(flowers.length * 4);
    mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
    mesh.thinInstanceSetBuffer('color', tints, 4, false);
    this.beds.set(key, { mesh, flowers, matrices, tints });
  }

  public update(
    key: string,
    health: (x: number, z: number) => number,
    blocked: ReadonlySet<number>,
  ): void {
    const bed = this.beds.get(key);
    if (!bed) return;
    const { mesh, flowers, matrices, tints } = bed;
    const { x: left, z: bottom } =
      mesh.parent instanceof Mesh ? mesh.parent.position : mesh.position;
    let count = 0;
    for (const { x, y, z, yaw, height, rank, colour } of flowers) {
      const growth = Math.min(1, (health(x, z) - rank) / 0.18);
      if (growth <= 0.02 || !scatterFits({ x, z, radius: FLOWER_RADIUS }, this.world, blocked))
        continue;
      const scale = height * growth,
        c = Math.cos(yaw) * scale,
        s = Math.sin(yaw) * scale;
      const { r, g, b } = Color3.FromHexString(colour);
      tints.set([r, g, b, 1], count * 4);
      matrices.set(
        [
          c,
          0,
          -s,
          0,
          0,
          scale,
          0,
          0,
          s,
          0,
          c,
          0,
          x * units - left,
          y * units,
          z * units - bottom,
          1,
        ],
        count++ * 16,
      );
    }
    showInstances(mesh, count);
    if (!count) return;
    mesh.thinInstanceBufferUpdated('matrix');
    mesh.thinInstanceBufferUpdated('color');
    mesh.thinInstanceRefreshBoundingInfo();
  }

  public remove(key: string): void {
    this.beds.get(key)?.mesh.dispose();
    this.beds.delete(key);
  }

  public dispose(): void {
    for (const key of this.beds.keys()) this.remove(key);
    this.material.dispose();
  }
}
