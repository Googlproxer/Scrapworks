import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { LandHabitat } from '@contracts/environment';
import type { WorldDefinition, WorldPosition } from '@contracts/world';
import { environmentCell } from '@core/environment-grid';
import { landSample, terrainProfile } from '@core/land-ecology';
import {
  assertTreeAreas,
  TREE_AREA_METRES,
  treeAreaMap,
  type TreeArea,
  type TreeAreaMap,
} from '@core/tree-areas';
import { terrainHeight, terrainWaterAt, WORLD_CHUNK_METRES } from '@core/world-terrain';
import { SCENE_UNITS_PER_METRE as units } from '@core/world-grid';
import { kaykitTree } from '../../../../art/world/kaykit-forest-v1/runtime/tree';
import { featheredCell } from '../../../../art/shaders/protagonist-builtins/feathered-cell';
import { terrainHash, terrainSeed, scatterFits } from './terrain-layout';

type Point = Pick<WorldPosition, 'x' | 'z'>;
export type TreeCorridor = readonly Point[];

export interface TreeSite extends WorldPosition {
  readonly yaw: number;
  readonly height: number;
  readonly radius: number;
  opacity: number;
}

/** Presentation-only world-space polylines on the Editor settings node. */
export function treeCorridors(value: unknown): TreeCorridor[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Expected tree corridor polylines');
  return value.map((line: unknown) => {
    if (!Array.isArray(line) || line.length < 2) throw new Error('Invalid tree corridor');
    return line.map((pair: unknown) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite))
        throw new Error('Expected a tree corridor point in centimetres');
      return { x: pair[0] / units, z: pair[1] / units };
    });
  });
}

function projection(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  return ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1);
}

function distance(p: Point, a: Point, b: Point, t: number): number {
  return Math.hypot(p.x - a.x - (b.x - a.x) * t, p.z - a.z - (b.z - a.z) * t);
}

/** Painted tree areas on the Editor settings node, beside the corridors. */
export function treeAreas(world: WorldDefinition, value: unknown): TreeAreaMap | undefined {
  if (value === undefined) return undefined;
  const { columns, rows, metresPerCell, origin } = world.grid;

  const tiles = (cells: number) => (cells * metresPerCell) / TREE_AREA_METRES;

  assertTreeAreas(value, tiles(columns), tiles(rows));
  return treeAreaMap(value, origin);
}

/** Trees stand in 10 m squares: one anywhere, plus one in each of 3 × 3 plots in a painted forest. */
const SQUARE = 10;
const PLOTS = 3;
const PLOT = SQUARE / PLOTS;
const SQUARES_PER_PATCH = Math.ceil(WORLD_CHUNK_METRES / SQUARE) + 1;
const MAX_TREES_PER_PATCH = SQUARES_PER_PATCH ** 2 * (1 + PLOTS ** 2);
/** Trunks closer than this read as one tree. */
const FOREST_SPACING = 2;

/** The share of candidates that grow. Painted areas also take trees onto high ground. */
function treeChance(habitat: LandHabitat, area: TreeArea | undefined): number {
  const shoreline = habitat === 'shoreline';
  switch (area) {
    case 'forest':
      return 0.9;
    case 'path':
      return shoreline ? 0.1 : 0.2;
    case 'meadow':
      return 0;
    default:
      return habitat === 'highland' ? 0 : shoreline ? 0.22 : 0.5;
  }
}

export function treeSites(
  world: WorldDefinition,
  left: number,
  bottom: number,
  corridors: readonly TreeCorridor[],
  areas?: TreeAreaMap,
): TreeSite[] {
  const seed = terrainSeed(world.id);
  const { origin } = world.grid;
  const sites: TreeSite[] = [];

  /** Only the patch that owns a position can grow a tree there. */
  function grow(x: number, z: number, random: (i: number) => number) {
    if (
      x < left ||
      x >= left + WORLD_CHUNK_METRES ||
      z < bottom ||
      z >= bottom + WORLD_CHUNK_METRES
    )
      return;
    const land = landSample(world, environmentCell(world, x, z));
    if (!land || random(2) >= treeChance(land.habitat, areas?.at(x, z))) return;
    const height = 2 + random(3),
      radius = height * 0.45;
    if (
      Math.hypot(x - world.spawn.x, z - world.spawn.z) < radius + 2 ||
      terrainProfile(world, x, z).length > 1.065 ||
      terrainWaterAt(world, x, z) ||
      !scatterFits({ x, z, radius }, world, empty)
    )
      return;
    const p = { x, z };
    if (
      corridors.some((line) =>
        line.some((b, i) => {
          if (!i) return false;
          const a = line[i - 1];
          return distance(p, a, b, Math.max(0, Math.min(1, projection(p, a, b)))) < 2 + radius;
        }),
      )
    )
      return;
    sites.push({
      x,
      z,
      y: terrainHeight(world, x, z),
      radius,
      height,
      yaw: random(4) * Math.PI * 2,
      opacity: 1,
    });
  }

  for (
    let row = Math.floor((bottom - origin.z) / SQUARE);
    row * SQUARE + origin.z < bottom + WORLD_CHUNK_METRES;
    row++
  ) {
    for (
      let col = Math.floor((left - origin.x) / SQUARE);
      col * SQUARE + origin.x < left + WORLD_CHUNK_METRES;
      col++
    ) {
      const random = (i: number) => terrainHash(col, row, seed ^ (31337 + i * 7919));

      const x = origin.x + col * SQUARE + 1.5 + random(0) * 7,
        z = origin.z + row * SQUARE + 1.5 + random(1) * 7;
      grow(x, z, random);
      if (!areas) continue;

      for (let plot = 0; plot < PLOTS ** 2; plot++) {
        const plotColumn = col * PLOTS + (plot % PLOTS),
          plotRow = row * PLOTS + Math.floor(plot / PLOTS);

        const forest = (i: number) => terrainHash(plotColumn, plotRow, seed ^ (60493 + i * 7919));

        const plotX = origin.x + (plotColumn + 0.24 + forest(0) * 0.52) * PLOT,
          plotZ = origin.z + (plotRow + 0.24 + forest(1) * 0.52) * PLOT;
        if (
          areas.at(plotX, plotZ) === 'forest' &&
          Math.hypot(plotX - x, plotZ - z) >= FOREST_SPACING
        )
          grow(plotX, plotZ, forest);
      }
    }
  }
  return sites;
}

const empty = new Set<number>();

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
  return distance(tree, player, camera, t) < tree.radius * growth + 0.22;
}

/** One shared mesh for the nine nearby patches. Camera changes touch only instance opacity. */
export class LandscapeTrees {
  private readonly mesh: Mesh;
  private readonly material;
  private readonly visible = new Map<string, { tree: TreeSite; growth: number }[]>();
  private instances: { tree: TreeSite; growth: number }[] = [];
  private readonly matrices = new Float32Array(9 * MAX_TREES_PER_PATCH * 16);
  private readonly colours = new Float32Array(9 * MAX_TREES_PER_PATCH * 4).fill(1);
  private dirty = false;
  private readonly corridors: TreeCorridor[];
  private readonly areas: TreeAreaMap | undefined;

  public constructor(
    owner: TransformNode,
    private readonly world: WorldDefinition,
  ) {
    const scene = owner.getScene();
    const settings = scene.getTransformNodeById(world.id)?.metadata;
    this.corridors = treeCorridors(settings?.treeCorridorsCm);
    this.areas = treeAreas(world, settings?.treeAreas);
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

  public sites(left: number, bottom: number): TreeSite[] {
    return treeSites(this.world, left, bottom, this.corridors, this.areas);
  }

  public update(
    key: string,
    sites: readonly TreeSite[],
    health: (x: number, z: number) => number,
    blocked: ReadonlySet<number>,
  ): void {
    const visible = [];
    for (const tree of sites) {
      const growth = Math.min(1, (health(tree.x, tree.z) - 0.9) * 10);
      if (growth <= 0.01 || !scatterFits({ ...tree, radius: tree.radius + 1 }, this.world, blocked))
        continue;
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
