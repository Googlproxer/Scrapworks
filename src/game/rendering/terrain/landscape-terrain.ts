import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Garden, LandscapeHealthUpdate } from '@contracts/environment';
import type { ChunkCoordinate, WorldDefinition, WorldPosition } from '@contracts/world';
import { ENVIRONMENT_SAMPLE_METRES, sampleHealth, environmentCell } from '@core/environment-grid';
import { scatterFits } from '@core/terrain-scatter';
import {
  chunkAt,
  chunkSurface,
  terrainHeight,
  waterAtTile,
  waterSurfaceAtTile,
  worldChunkKey,
  WORLD_CHUNK_METRES,
} from '@core/world-terrain';
import { kaykitScatter } from '../../../../art/world/kaykit-forest-v1/runtime/meshes';
import { featheredCell } from '../../../../art/shaders/protagonist-builtins/feathered-cell';
import { createTerrainScatter, type PatchBounds, type ScatterCandidate } from './terrain-layout';
import { terrainMaterial } from './terrain-material';
import { landSample, terrainProfile } from '@core/land-ecology';
import { gardenAt, gardenTouchesPatch } from '@core/tree-sites';
import { LandscapeFlowers } from './landscape-flowers';
import { showInstances } from './show-instances';
import { LandscapeTrees, type DrawnTree } from './landscape-trees';

type HealthChunks = LandscapeHealthUpdate['chunks'];

interface ScatterBatch {
  readonly mesh: Mesh;
  readonly candidates: readonly ScatterCandidate[];
  readonly matrices: Float32Array;
  readonly tints: Float32Array;
}

interface Patch {
  readonly coordinate: ChunkCoordinate;
  readonly ground: Mesh;
  readonly colours: Float32Array;
  readonly water?: Mesh;
  readonly waterColours: number[];
  readonly waterSamples: readonly { x: number; z: number; id: string }[];
  readonly scatter: ScatterBatch[];
  readonly x: number;
  readonly z: number;
  readonly positions: Float32Array;
  treeSites?: DrawnTree[];
  scatterHealth?: HealthChunks[string];
  health?: readonly HealthChunks[string][];
  /** Something it depends on besides its own land health changed. */
  stale?: boolean;
}

/**
 * How much greener than other land a garden's ground is at the same health. The painted soil
 * keeps bare patches up to a greenness of about 1.55, so restored land outside gardens shows some.
 */
const GARDEN_GREENNESS = 1.55;

const NO_GARDENS: readonly Garden[] = [];

/** The same whenever two gardens grow the same plants, whichever publication they came in. */
const gardenKey = ({ x, z, radius }: Garden) => `${x},${z},${radius}`;

export class LandscapeTerrain {
  public readonly trees: LandscapeTrees;
  private readonly flowers: LandscapeFlowers;
  private readonly scene;
  private readonly material;
  private readonly waterMaterial;
  private readonly scatterMaterials;
  private readonly patches = new Map<string, Patch>();
  private centre?: ChunkCoordinate;
  private terrainQueue: ChunkCoordinate[] = [];
  private health?: HealthChunks;
  private blocked?: ReadonlySet<number>;
  private gardens = NO_GARDENS;
  private readonly detail = new Set<Patch>();

  public constructor(
    private readonly owner: TransformNode,
    private readonly definition: WorldDefinition,
  ) {
    this.scene = owner.getScene();
    this.trees = new LandscapeTrees(owner, definition);
    this.material = terrainMaterial(this.scene, definition);
    this.waterMaterial = featheredCell(
      'landscape-water',
      this.scene,
      null,
      Color3.White(),
      0.03,
      true,
    );
    this.waterMaterial.backFaceCulling = false;
    // The terrain and water meet at the baked rim. Bias only the depth test at contact.
    this.waterMaterial.zOffset = -1;
    this.waterMaterial.Fragment_Before_Lights(`
      vec2 swWaterP = vPositionW.xz * 0.01;
      float swWaterBands = sin(swWaterP.x * 1.62 + sin(swWaterP.y * 0.89) * 1.35) * sin(swWaterP.y * 0.52);
      float swWaterRibbons = smoothstep(0.61, 0.72, swWaterBands) * 0.035;
      float swShallow = 1.0 - smoothstep(0.0, 1.0, vColor.g);
      vec3 swWaterDeep = mix(vec3(0.22, 0.31, 0.29), vec3(0.16, 0.55, 0.69), vColor.r);
      vec3 swWaterEdge = mix(vec3(0.40, 0.39, 0.26), vec3(0.43, 0.65, 0.56), vColor.r);
      baseColor.rgb = mix(swWaterDeep, swWaterEdge, swShallow * 0.71) + swWaterRibbons;
    `);
    this.scatterMaterials = {
      rock: this.colourMaterial('landscape-stone', Color3.FromHexString('#77756f')),
      grass: this.colourMaterial('landscape-grass', Color3.FromHexString('#82984e')),
      shrub: this.colourMaterial('landscape-shrub', Color3.FromHexString('#637836')),
    };
    this.flowers = new LandscapeFlowers(
      definition,
      this.colourMaterial('landscape-flower', Color3.White()),
    );
    const placeholder = this.scene.getMeshByName('ground');
    if (placeholder) placeholder.setEnabled(false);
  }

  private colourMaterial(name: string, colour: Color3): StandardMaterial {
    const material = new StandardMaterial(name, this.scene);
    material.diffuseColor = colour;
    material.specularColor = Color3.Black();
    material.backFaceCulling = false;
    return material;
  }

  private healthAt(health: HealthChunks, x: number, z: number, source?: string): number {
    return sampleHealth(health, environmentCell(this.definition, x, z), source) / 100;
  }

  private blendedHealth(health: HealthChunks, x: number, z: number): number {
    const half = ENVIRONMENT_SAMPLE_METRES / 2;
    const { origin } = this.definition.grid;
    const u = (x - origin.x - half) / ENVIRONMENT_SAMPLE_METRES;
    const v = (z - origin.z - half) / ENVIRONMENT_SAMPLE_METRES;
    const firstX = origin.x + Math.floor(u) * ENVIRONMENT_SAMPLE_METRES + half;
    const firstZ = origin.z + Math.floor(v) * ENVIRONMENT_SAMPLE_METRES + half;
    const dx = u - Math.floor(u),
      dz = v - Math.floor(v);
    const a = this.healthAt(health, firstX, firstZ),
      b = this.healthAt(health, firstX + half * 2, firstZ);
    const c = this.healthAt(health, firstX, firstZ + half * 2),
      d = this.healthAt(health, firstX + half * 2, firstZ + half * 2);
    return (a + (b - a) * dx) * (1 - dz) + (c + (d - c) * dx) * dz;
  }

  private create(coordinate: ChunkCoordinate): Patch | undefined {
    const geometry = chunkSurface(this.definition, coordinate);
    if (!geometry) return undefined;
    const { x, z, indices, positions } = geometry;
    const key = worldChunkKey(coordinate);
    const ground = new Mesh(`environment-cells:${key}`, this.scene);
    ground.parent = this.owner;
    ground.position.set(x * 100, 0, z * 100);
    ground.material = this.material;
    ground.metadata = { terrain: true };
    ground.receiveShadows = true;
    const colours = new Float32Array((positions.length / 3) * 4);
    const normals = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const px = x + positions[i],
        pz = z + positions[i + 2];
      const { dx, dz, length, rock } = terrainProfile(this.definition, px, pz);
      normals.set([-dx / length, 1 / length, -dz / length], i);
      const land = landSample(this.definition, environmentCell(this.definition, px, pz));
      colours.set([0, rock, Number(land?.habitat === 'shoreline'), 1], (i / 3) * 4);
    }
    const data = new VertexData();
    data.positions = positions.map((value) => value * 100);
    data.indices = indices;
    data.normals = normals;
    data.colors = colours;
    data.applyToMesh(ground, true);

    const waterData = this.waterGeometry(coordinate, x, z);
    const water = waterData.samples.length
      ? new Mesh(`environment-water:${key}`, this.scene)
      : undefined;
    if (water) {
      water.parent = this.owner;
      water.position.copyFrom(ground.position);
      water.material = this.waterMaterial;
      water.isPickable = false;
      waterData.data.applyToMesh(water, true);
    }
    return {
      coordinate,
      ground,
      colours,
      water,
      waterColours: waterData.colours,
      waterSamples: waterData.samples,
      scatter: [],
      x,
      z,
      positions,
    };
  }

  private waterGeometry({ column, row }: ChunkCoordinate, x: number, z: number) {
    const samples: Patch['waterSamples'][number][] = [];
    const positions: number[] = [],
      indices: number[] = [],
      normals: number[] = [],
      colours: number[] = [];
    const { origin, metresPerCell: size } = this.definition.grid;
    const count = WORLD_CHUNK_METRES / size;
    for (let dz = 0; dz < count; dz++)
      for (let dx = 0; dx < count; dx++) {
        const surface = waterSurfaceAtTile(this.definition, {
          column: column * count + dx,
          row: row * count + dz,
        });
        if (!surface) continue;
        const { source, sample } = surface;
        const x0 = dx * size * 100,
          z0 = dz * size * 100,
          side = size * 100;
        const y = source.elevation * 100,
          i = positions.length / 3;
        positions.push(x0, y, z0, x0 + side, y, z0, x0 + side, y, z0 + side, x0, y, z0 + side);
        indices.push(i, i + 2, i + 1, i, i + 3, i + 2);
        for (const [cornerX, cornerZ] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          normals.push(0, 1, 0);
          const tx = column * count + dx + cornerX,
            tz = row * count + dz + cornerZ;
          const depth = source.terrainShore
            ? (source.elevation -
                terrainHeight(
                  this.definition,
                  x + (dx + cornerX) * size,
                  z + (dz + cornerZ) * size,
                )) /
              0.85
            : Number(
                [
                  [0, 0],
                  [-1, 0],
                  [0, -1],
                  [-1, -1],
                ].every(
                  ([stepX, stepZ]) =>
                    waterAtTile(this.definition, { column: tx + stepX, row: tz + stepZ })?.id ===
                    source.id,
                ),
              );
          colours.push(0, depth, 1, 1);
        }
        samples.push({
          x: origin.x + (sample.column + 0.5) * size,
          z: origin.z + (sample.row + 0.5) * size,
          id: source.id,
        });
      }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.colors = colours;
    return { data, samples, colours };
  }

  private bounds({ x, z }: Patch): PatchBounds {
    return { minX: x, minZ: z, maxX: x + WORLD_CHUNK_METRES, maxZ: z + WORLD_CHUNK_METRES };
  }

  private gardensIn({ x, z }: Patch): readonly Garden[] {
    return this.gardens.filter((garden) => gardenTouchesPatch(garden, x, z));
  }

  /** Trees and flowers depend on the gardens; grass, shrubs and stones keep their places. */
  private plantGardens(patch: Patch): void {
    patch.treeSites = this.trees.sites(patch.x, patch.z, this.gardens);
    const key = worldChunkKey(patch.coordinate);
    this.flowers.plant(key, patch.ground, this.bounds(patch), this.gardens);
  }

  private changeGardens(gardens: readonly Garden[]): void {
    const before = new Map(this.gardens.map((garden) => [gardenKey(garden), garden]));
    const after = new Map(gardens.map((garden) => [gardenKey(garden), garden]));
    this.gardens = gardens;
    const changed = [
      ...[...before].filter(([key]) => !after.has(key)),
      ...[...after].filter(([key]) => !before.has(key)),
    ];
    for (const patch of this.patches.values()) {
      if (!changed.some(([, garden]) => gardenTouchesPatch(garden, patch.x, patch.z))) continue;
      // Forget what the ground was painted for, so it is painted again.
      patch.health = undefined;
      if (!this.detail.has(patch)) continue;
      this.plantGardens(patch);
      patch.stale = true;
    }
  }

  private addScatter(patch: Patch): void {
    this.plantGardens(patch);
    const groups = new Map<number, ScatterCandidate[]>();
    for (const candidate of createTerrainScatter(this.definition, this.bounds(patch))) {
      const group = groups.get(candidate.model) ?? [];
      group.push(candidate);
      groups.set(candidate.model, group);
    }
    for (const [model, candidates] of groups) {
      const asset = kaykitScatter[model];
      const mesh = new Mesh(
        `landscape-scatter:${worldChunkKey(patch.coordinate)}:${model}`,
        this.scene,
      );
      mesh.parent = patch.ground;
      mesh.isPickable = false;
      mesh.metadata = { environmentScatter: true, kind: asset.kind };
      mesh.material = this.scatterMaterials[asset.kind];
      const data = new VertexData();
      data.positions = asset.positions.map((value) => value * 100);
      data.indices = [...asset.indices];
      data.normals = [...asset.normals];
      data.applyToMesh(mesh);
      const matrices = new Float32Array(candidates.length * 16);
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      const tints = new Float32Array(candidates.length * 4);
      mesh.thinInstanceSetBuffer('color', tints, 4, false);
      patch.scatter.push({ mesh, candidates, matrices, tints });
    }
  }

  private updateScatter(patch: Patch, health: HealthChunks, blocked: ReadonlySet<number>): void {
    const key = worldChunkKey(patch.coordinate);

    const healthAt = (x: number, z: number) => this.healthAt(health, x, z);

    this.trees.update(key, patch.treeSites!, healthAt, blocked);
    this.flowers.update(key, healthAt, blocked);
    const gardens = this.gardensIn(patch);
    for (const batch of patch.scatter) {
      let count = 0;
      for (const candidate of batch.candidates) {
        const asset = kaykitScatter[candidate.model];
        const recovery = this.healthAt(health, candidate.x, candidate.z);
        if (asset.kind !== 'rock' && recovery <= candidate.rank) continue;
        const habitat = landSample(
          this.definition,
          environmentCell(this.definition, candidate.x, candidate.z),
        )?.habitat;
        const rocky = habitat === 'highland' && !gardenAt(gardens, candidate.x, candidate.z),
          bank = habitat === 'shoreline';
        // Keep a few early pioneers on stone. Higher-ranked plants never take root here.
        const threshold = candidate.rank * (rocky ? 1.55 : 1);
        const growth =
          asset.kind === 'rock'
            ? 1
            : Math.min(1, (recovery - threshold) / 0.18) * (rocky ? 0.65 : bank ? 1.22 : 1);
        if (growth <= 0.02 || !scatterFits(candidate, this.definition, blocked)) continue;
        const height = terrainHeight(this.definition, candidate.x, candidate.z);
        const tint = 0.88 + candidate.tint * 0.24;
        batch.tints.set(
          asset.kind === 'rock'
            ? [tint, tint, tint, 1]
            : [
                tint * (bank ? 0.8 : 1.15 - recovery * 0.15),
                tint * (bank ? 1.12 : 1),
                tint * (bank ? 1.25 : 0.92),
                1,
              ],
          count * 4,
        );
        const width = (candidate.width / Math.max(asset.width, asset.depth)) * growth;
        const scaleY = (candidate.height / asset.height) * growth;
        const c = Math.cos(candidate.yaw) * width,
          s = Math.sin(candidate.yaw) * width;
        batch.matrices.set(
          [
            c,
            0,
            -s,
            0,
            0,
            scaleY,
            0,
            0,
            s,
            0,
            c,
            0,
            (candidate.x - patch.x) * 100,
            height * 100,
            (candidate.z - patch.z) * 100,
            1,
          ],
          count++ * 16,
        );
      }
      showInstances(batch.mesh, count);
      if (count) {
        batch.mesh.thinInstanceBufferUpdated('matrix');
        batch.mesh.thinInstanceBufferUpdated('color');
        batch.mesh.thinInstanceRefreshBoundingInfo();
      }
    }
  }

  private markClearanceChanges(blocked: ReadonlySet<number>): void {
    const before = this.blocked;
    if (!before || before === blocked) return;
    const { origin, columns, metresPerCell } = this.definition.grid;
    // Include roots across a patch boundary. A full crown plus equipment margin is at most 2.35 m.
    const margin = 3;

    const mark = (index: number) => {
      const x = origin.x + (index % columns) * metresPerCell;
      const z = origin.z + Math.floor(index / columns) * metresPerCell;
      for (const patch of this.detail)
        if (
          x + metresPerCell >= patch.x - margin &&
          x <= patch.x + WORLD_CHUNK_METRES + margin &&
          z + metresPerCell >= patch.z - margin &&
          z <= patch.z + WORLD_CHUNK_METRES + margin
        )
          patch.stale = true;
    };

    for (const index of before) if (!blocked.has(index)) mark(index);
    for (const index of blocked) if (!before.has(index)) mark(index);
  }

  public update(
    position: WorldPosition,
    health: HealthChunks,
    blocked: ReadonlySet<number>,
    gardens = NO_GARDENS,
  ): void {
    const { origin, columns, rows, metresPerCell } = this.definition.grid;
    const centre = chunkAt(position.x, position.z, origin);
    const moved = this.centre?.column !== centre.column || this.centre.row !== centre.row;

    const distance = (coordinate: ChunkCoordinate) =>
      Math.max(Math.abs(centre.column - coordinate.column), Math.abs(centre.row - coordinate.row));

    if (moved) {
      this.centre = centre;
      this.terrainQueue = [];
      // Keep the entire ground and shoreline visible, adding the nearest missing patches first.
      for (let row = 0; row * WORLD_CHUNK_METRES < rows * metresPerCell; row++)
        for (let column = 0; column * WORLD_CHUNK_METRES < columns * metresPerCell; column++) {
          const coordinate = { column, row };
          if (!this.patches.has(worldChunkKey(coordinate))) this.terrainQueue.push(coordinate);
        }
      this.terrainQueue.sort((a, b) => distance(b) - distance(a));
      for (const patch of this.detail) {
        if (distance(patch.coordinate) <= 1) continue;
        for (const batch of patch.scatter) batch.mesh.dispose();
        this.trees.remove(worldChunkKey(patch.coordinate));
        this.flowers.remove(worldChunkKey(patch.coordinate));
        patch.treeSites = undefined;
        patch.scatter.length = 0;
        this.detail.delete(patch);
      }
    }
    const created: Patch[] = [];
    for (let i = 0; i < 2; i++) {
      const coordinate = this.terrainQueue.pop();
      if (!coordinate) break;
      const patch = this.create(coordinate);
      if (!patch) continue;
      this.patches.set(worldChunkKey(coordinate), patch);
      created.push(patch);
    }
    const recolour = this.health !== health;
    const replanted = this.gardens !== gardens;
    if (!moved && !recolour && !replanted && this.blocked === blocked && !created.length) return;
    if (replanted) this.changeGardens(gardens);
    this.health = health;
    this.markClearanceChanges(blocked);
    this.blocked = blocked;
    for (const patch of recolour || replanted ? this.patches.values() : created)
      this.updateColours(patch, health);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const patch = this.patches.get(
          worldChunkKey({
            column: centre.column + dx,
            row: centre.row + dz,
          }),
        );
        if (!patch) continue;
        if (!this.detail.has(patch)) {
          this.detail.add(patch);
          this.addScatter(patch);
        } else if (patch.scatterHealth === health[worldChunkKey(patch.coordinate)] && !patch.stale)
          continue;
        this.updateScatter(patch, health, blocked);
        patch.scatterHealth = health[worldChunkKey(patch.coordinate)];
        patch.stale = false;
      }
  }

  private updateColours(patch: Patch, health: HealthChunks): void {
    const { coordinate } = patch;
    const neighbors = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        neighbors.push(
          health[worldChunkKey({ column: coordinate.column + dx, row: coordinate.row + dz })],
        );
    const changed =
      !patch.health || neighbors.some((neighbor, index) => neighbor !== patch.health![index]);
    if (changed) {
      patch.health = neighbors;
      const gardens = this.gardensIn(patch);
      for (let i = 0; i < patch.positions.length; i += 3) {
        const x = patch.x + patch.positions[i],
          z = patch.z + patch.positions[i + 2];
        const greenness = gardenAt(gardens, x, z) ? GARDEN_GREENNESS : 1;
        patch.colours[(i / 3) * 4] = this.blendedHealth(health, x, z) * greenness;
      }
      patch.ground.updateVerticesData(VertexBuffer.ColorKind, patch.colours);
      if (patch.water) {
        for (const [sampleIndex, { x, z, id }] of patch.waterSamples.entries()) {
          const value = this.healthAt(health, x, z, id);
          for (let corner = 0; corner < 4; corner++)
            patch.waterColours[sampleIndex * 16 + corner * 4] = value;
        }
        patch.water.updateVerticesData(VertexBuffer.ColorKind, patch.waterColours);
      }
    }
  }

  public dispose(): void {
    this.trees.dispose();
    this.flowers.dispose();
    for (const patch of this.patches.values()) {
      patch.water?.dispose();
      patch.ground.dispose();
    }
    this.patches.clear();
    this.material.dispose();
    this.waterMaterial.dispose();
    for (const material of Object.values(this.scatterMaterials)) material.dispose();
  }
}
