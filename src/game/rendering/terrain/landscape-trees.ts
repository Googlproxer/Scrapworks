import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Garden } from '@contracts/environment';
import type { WorldDefinition, WorldPosition } from '@contracts/world';
import {
  distanceAlong,
  MAX_TREES_PER_PATCH,
  projection,
  treeGrowth,
  treeHasRoom,
  treeSites,
  type TreeSite,
} from '@core/tree-sites';
import { SCENE_UNITS_PER_METRE as units } from '@core/world-grid';
import { kaykitTree } from '../../../../art/world/kaykit-forest-v1/runtime/tree';
import { featheredCell } from '../../../../art/shaders/protagonist-builtins/feathered-cell';

/** A tree with the opacity that keeps it from hiding the player. */
export interface DrawnTree extends TreeSite {
  opacity: number;
}

export function treeObstructs(
  tree: TreeSite,
  growth: number,
  camera: WorldPosition,
  player: WorldPosition,
): boolean {
  const top = tree.y + tree.height * growth,
    chest = player.y + 0.85;
  const dy = camera.y - chest;
  let min = 0,
    max = 1;
  if (Math.abs(dy) < 1e-6) {
    if (chest < tree.y || chest > top) return false;
  } else {
    const t1 = (tree.y - chest) / dy,
      t2 = (top - chest) / dy;
    min = Math.max(0, Math.min(t1, t2));
    max = Math.min(1, Math.max(t1, t2));
    if (max < min) return false;
  }
  const t = Math.max(min, Math.min(max, projection(tree, player, camera)));
  return distanceAlong(tree, player, camera, t) < tree.radius * growth + 0.22;
}

/** One shared mesh for the nine nearby patches. Camera changes touch only instance opacity. */
export class LandscapeTrees {
  private readonly mesh: Mesh;
  private readonly material;
  private readonly visible = new Map<string, { tree: DrawnTree; growth: number }[]>();
  private instances: { tree: DrawnTree; growth: number }[] = [];
  private readonly matrices = new Float32Array(9 * MAX_TREES_PER_PATCH * 16);
  private readonly colours = new Float32Array(9 * MAX_TREES_PER_PATCH * 4).fill(1);
  private dirty = false;

  public constructor(
    owner: TransformNode,
    private readonly world: WorldDefinition,
  ) {
    const scene = owner.getScene();
    const mesh = (this.mesh = new Mesh('landscape-trees', scene));
    mesh.parent = owner;
    mesh.metadata = { environmentScatter: true, kind: 'tree' };
    mesh.isPickable = false;
    const data = new VertexData();
    data.positions = kaykitTree.positions.map((v) => v * units);
    data.indices = kaykitTree.indices;
    data.normals = kaykitTree.normals;
    data.colors = kaykitTree.colours;
    data.applyToMesh(mesh);
    this.material = featheredCell('landscape-tree', scene, null, Color3.White(), 0.025, true);
    // Screen-door coverage retains depth testing and avoids sorting transparent tree batches.
    this.material.Fragment_Before_Lights(`
#ifdef INSTANCESCOLOR
      float threshold = fract(52.982 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
      if (threshold >= vColor.a) discard;
#endif
    `);
    mesh.material = this.material;
    mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
    mesh.thinInstanceSetBuffer('color', this.colours, 4, false);
    mesh.thinInstanceCount = 0;
    mesh.setEnabled(false);
  }

  public sites(left: number, bottom: number, gardens?: readonly Garden[]): DrawnTree[] {
    return treeSites(this.world, left, bottom, gardens).map((tree) => ({ ...tree, opacity: 1 }));
  }

  public update(
    key: string,
    sites: readonly DrawnTree[],
    health: (x: number, z: number) => number,
    blocked: ReadonlySet<number>,
  ): void {
    const visible = [];
    for (const tree of sites) {
      const growth = treeGrowth(health(tree.x, tree.z), tree.garden);
      if (growth <= 0.01 || !treeHasRoom(tree, this.world, blocked)) continue;
      visible.push({ tree, growth });
    }
    const before = this.visible.get(key);
    if (!visible.length) this.remove(key);
    else if (
      !before ||
      before.length !== visible.length ||
      visible.some(({ tree, growth }, i) => tree !== before[i].tree || growth !== before[i].growth)
    ) {
      this.visible.set(key, visible);
      this.dirty = true;
    }
  }

  public remove(key: string): void {
    if (this.visible.delete(key)) this.dirty = true;
  }

  public frame(camera: WorldPosition | undefined, player: WorldPosition, seconds: number): void {
    let recolour = this.dirty;
    if (this.dirty) {
      this.instances = [...this.visible.values()].flat();
      for (const [i, { tree, growth }] of this.instances.entries()) {
        const scale = (tree.height * growth) / kaykitTree.height,
          c = Math.cos(tree.yaw) * scale,
          s = Math.sin(tree.yaw) * scale;
        this.matrices.set(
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
            tree.x * units,
            tree.y * units,
            tree.z * units,
            1,
          ],
          i * 16,
        );
      }
      this.mesh.thinInstanceCount = this.instances.length;
      this.mesh.setEnabled(this.instances.length > 0);
      if (this.instances.length) {
        this.mesh.thinInstanceBufferUpdated('matrix');
        this.mesh.thinInstanceRefreshBoundingInfo();
      }
      this.dirty = false;
    }
    for (const [i, { tree, growth }] of this.instances.entries()) {
      const target = camera && treeObstructs(tree, growth, camera, player) ? 0.25 : 1;
      if (tree.opacity !== target) {
        const diff = target - tree.opacity;
        tree.opacity = camera
          ? tree.opacity + Math.sign(diff) * Math.min(Math.abs(diff), seconds * 5)
          : 1;
        recolour = true;
      }
      this.colours[i * 4 + 3] = tree.opacity;
    }
    if (recolour && this.instances.length) this.mesh.thinInstanceBufferUpdated('color');
  }

  public dispose(): void {
    this.visible.clear();
    this.mesh.dispose();
    this.material.dispose();
  }
}
