import { Ray } from '@babylonjs/core/Culling/ray';
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { CardinalDirection } from '@contracts/environment';
import type { ConveyorTurn } from '@contracts/transport';
import type { BuildingView } from '@contracts/world';
import { MACHINERY_SPATIAL } from '@content/machinery-spatial';
import { WORLD_CHUNK_METRES } from '@core/world-terrain';
import { buildingColour, machineGeometry, syncJunctionDirections } from './machine-geometry';
import { inclineSegment, PORT_MARKER_MATERIAL, positionConveyorExit } from './port-marker';

/** Everything that changes a building's shape, so equal keys can share one model. */
interface Shape {
  readonly building: BuildingView;
  readonly turn: ConveyorTurn;
  readonly overflow?: CardinalDirection;
}

interface Model {
  readonly body: VertexData;
  readonly markers?: VertexData;
  readonly material: StandardMaterial;
  /** Never drawn: holds the triangles that pointer and camera rays are tested against. */
  readonly target: Mesh;
  /** Farthest vertex from the building's own origin. */
  readonly reach: number;
}

/** Buildings of one shape within one map square, drawn together and culled together. */
interface Batch {
  readonly model: Model;
  readonly meshes: readonly Mesh[];
  readonly entries: Entry[];
  matrices: Float32Array;
  resized: boolean;
}

interface Entry {
  shape: Shape;
  model: Model;
  key: string;
  slot: number;
  batch?: Batch;
  lifted?: { readonly meshes: readonly Mesh[]; holders: number };
}

/** A building temporarily drawn by its own meshes, so it can fade or be tinted alone. */
export interface LiftedBuilding {
  readonly meshes: readonly Mesh[];
  release(): void;
}

export interface BuildingPick {
  readonly id: string;
  readonly buildingId: BuildingView['buildingId'];
  readonly distance: number;
}

/** Column vectors of a building's transform: rotation about Y, a slope along its length, position. */
function writeMatrix(
  { position, rotation, rise = 0 }: BuildingView,
  target: Float32Array,
  at: number,
): void {
  const angle = (rotation * Math.PI) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  target.fill(0, at, at + 16);
  target[at] = target[at + 10] = cos;
  target[at + 2] = -sin;
  target[at + 8] = sin;
  target[at + 5] = target[at + 15] = 1;
  target[at + 9] = rise;
  target[at + 12] = position.x * 100;
  target[at + 13] = position.y * 100;
  target[at + 14] = position.z * 100;
}

const matrixOf = (building: BuildingView): Matrix => {
  const values = new Float32Array(16);
  writeMatrix(building, values, 0);
  return Matrix.FromArray(values);
};

const modelKey = ({ building, turn, overflow }: Shape): string => {
  const { buildingId, pipeTurn = 'straight', rotation } = building;
  if (buildingId === 'conveyor') return `conveyor:${turn}`;
  if (buildingId === 'pipe') return `pipe:${pipeTurn}`;
  // A junction's north mark keeps facing north however the junction is turned.
  if (buildingId === 'pipe-junction') return `pipe-junction:${rotation}:${overflow ?? ''}`;
  return buildingId;
};

/**
 * Draws all buildings of one shape in a map square with one draw call, however many there are.
 * Buildings have no meshes of their own here, so picking and per-building effects go through this
 * class. Shoreline machines fit their pipe to the bank one by one and are left to `EntityView`.
 */
export class BuildingBatches {
  private readonly models = new Map<string, Model>();
  private readonly materials = new Map<string, StandardMaterial>();
  private readonly batches = new Map<string, Batch>();
  private readonly entries = new Map<string, Entry>();
  private readonly lifted = new Set<Entry>();
  private readonly changed = new Set<Batch>();

  public constructor(private readonly scene: Scene) {}

  public static draws(kind: BuildingView['buildingId']): boolean {
    return kind !== 'test-building' && !MACHINERY_SPATIAL[kind].shoreline;
  }

  public buildings(): BuildingView[] {
    return Array.from(this.entries.values(), ({ shape }) => shape.building);
  }

  public get(id: string): BuildingView | undefined {
    return this.entries.get(id)?.shape.building;
  }

  public set(building: BuildingView): void {
    const previous = this.entries.get(building.id)?.shape;
    if (previous?.building === building) return;
    this.reshape(building.id, { turn: 'straight', ...previous, building });
  }

  /** Point a belt's exit marker at the side its items leave from. */
  public turnBelt(id: string, turn: ConveyorTurn): void {
    const shape = this.entries.get(id)?.shape;
    if (shape && shape.turn !== turn) this.reshape(id, { ...shape, turn });
  }

  public setOverflow(id: string, overflow?: CardinalDirection): void {
    const shape = this.entries.get(id)?.shape;
    if (shape && shape.overflow !== overflow) this.reshape(id, { ...shape, overflow });
  }

  public remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    this.takeOut(entry);
    this.discardLifted(entry);
  }

  /** Remove every building that is not in the set. */
  public retain(ids: ReadonlySet<string>): void {
    for (const id of this.entries.keys()) if (!ids.has(id)) this.remove(id);
  }

  /** Upload what changed since the last call. */
  public flush(): void {
    for (const batch of this.changed) {
      const { entries, matrices, meshes } = batch;
      for (const mesh of meshes) {
        if (batch.resized) mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
        mesh.thinInstanceCount = entries.length;
        if (!batch.resized) mesh.thinInstanceBufferUpdated('matrix');
        mesh.thinInstanceRefreshBoundingInfo();
      }
      batch.resized = false;
    }
    this.changed.clear();
  }

  /** The nearest building a world ray hits, including one that is currently lifted. */
  public pick(ray: Ray): BuildingPick | null {
    let nearest: BuildingPick | null = null;

    const test = (entry: Entry) => {
      const { building } = entry.shape;
      const distance = this.hit(ray, entry);
      if (distance !== null && distance < (nearest?.distance ?? Infinity))
        nearest = { id: building.id, buildingId: building.buildingId, distance };
    };

    for (const { meshes, entries } of this.batches.values())
      if (ray.intersectsSphere(meshes[0].getBoundingInfo().boundingSphere)) entries.forEach(test);
    this.lifted.forEach(test);
    return nearest;
  }

  /** World-space bounds of one building's body. */
  public bounds(id: string): BoundingInfo | undefined {
    const entry = this.entries.get(id);
    if (!entry) return;
    const { minimum, maximum } = entry.model.target.getRawBoundingInfo();
    return new BoundingInfo(minimum, maximum, matrixOf(entry.shape.building));
  }

  /** Take one building out of its batch until every holder releases it. */
  public lift(id: string): LiftedBuilding | undefined {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (!entry.lifted) {
      this.takeOut(entry);
      entry.lifted = { meshes: this.ownMeshes(entry), holders: 0 };
      this.lifted.add(entry);
      this.flush();
    }
    const current = entry.lifted;
    let held = true;
    current.holders++;
    return {
      meshes: current.meshes,
      release: () => {
        if (!held) return;
        held = false;
        // A rebuilt or removed building has already discarded these meshes.
        if (--current.holders || entry.lifted !== current) return;
        this.discardLifted(entry);
        this.putIn(entry);
        this.flush();
      },
    };
  }

  public dispose(): void {
    for (const entry of this.lifted) this.discardLifted(entry);
    for (const { meshes } of this.batches.values()) for (const mesh of meshes) mesh.dispose();
    for (const { target } of this.models.values()) target.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.batches.clear();
    this.models.clear();
    this.materials.clear();
    this.entries.clear();
    this.changed.clear();
  }

  private reshape(id: string, shape: Shape): void {
    const name = modelKey(shape);
    const { x, z } = shape.building.position;
    const square = [x, z].map((metres) => Math.floor(metres / WORLD_CHUNK_METRES)).join(',');
    const key = `${name}@${square}`;
    let entry = this.entries.get(id);
    if (entry?.batch && entry.key === key) {
      entry.shape = shape;
      writeMatrix(shape.building, entry.batch.matrices, entry.slot * 16);
      this.changed.add(entry.batch);
      return;
    }
    const model = this.models.get(name) ?? this.build(name, shape);
    if (entry) {
      this.takeOut(entry);
      this.discardLifted(entry);
      Object.assign(entry, { shape, model, key });
    } else {
      entry = { shape, model, key, slot: 0 };
      this.entries.set(id, entry);
    }
    this.putIn(entry);
  }

  private putIn(entry: Entry): void {
    const batch = this.batches.get(entry.key) ?? this.createBatch(entry);
    entry.batch = batch;
    entry.slot = batch.entries.push(entry) - 1;
    if (batch.entries.length * 16 > batch.matrices.length) {
      const matrices = new Float32Array(batch.matrices.length * 2);
      matrices.set(batch.matrices);
      batch.matrices = matrices;
      batch.resized = true;
    }
    writeMatrix(entry.shape.building, batch.matrices, entry.slot * 16);
    this.changed.add(batch);
  }

  /** The last building of the batch moves into the free slot, so the drawn ones stay contiguous. */
  private takeOut(entry: Entry): void {
    const { batch, slot } = entry;
    if (!batch) return;
    entry.batch = undefined;
    const last = batch.entries.pop()!;
    if (last !== entry) {
      batch.entries[slot] = last;
      last.slot = slot;
      writeMatrix(last.shape.building, batch.matrices, slot * 16);
    }
    if (batch.entries.length) {
      this.changed.add(batch);
      return;
    }
    // Without instances Babylon would draw the model once at the map's origin.
    this.changed.delete(batch);
    this.batches.delete(entry.key);
    for (const mesh of batch.meshes) mesh.dispose();
  }

  private createBatch({ key, model }: Entry): Batch {
    const batch: Batch = {
      model,
      meshes: this.meshes(model, `buildings:${key}`),
      entries: [],
      matrices: new Float32Array(4 * 16),
      resized: true,
    };
    batch.meshes[0].metadata = { buildingBatch: true };
    this.batches.set(key, batch);
    return batch;
  }

  /** The body, then the port markers if the building has any. */
  private meshes(model: Model, name: string): Mesh[] {
    const body = new Mesh(name, this.scene);
    model.body.applyToMesh(body);
    body.material = model.material;
    const meshes = [body];
    if (model.markers) {
      const markers = new Mesh(`${name}:ports`, this.scene);
      model.markers.applyToMesh(markers);
      markers.material = this.scene.getMaterialByName(PORT_MARKER_MATERIAL);
      meshes.push(markers);
    }
    // Rays are tested in `pick`, which knows which building an instance belongs to.
    for (const mesh of meshes) mesh.isPickable = false;
    return meshes;
  }

  private ownMeshes({ model, shape: { building } }: Entry): Mesh[] {
    const meshes = this.meshes(model, `entity:${building.id}`);
    const { x, y, z } = building.position;
    for (const mesh of meshes) {
      mesh.position.set(x * 100, y * 100, z * 100);
      mesh.rotation.y = (building.rotation * Math.PI) / 2;
      inclineSegment(mesh, building.rise);
    }
    // Not a `worldEntity`: `pick` already covers lifted buildings, so scene rays must skip them.
    meshes[0].metadata = { buildingBatch: true };
    return meshes;
  }

  private discardLifted(entry: Entry): void {
    if (!entry.lifted) return;
    for (const mesh of entry.lifted.meshes) mesh.dispose();
    entry.lifted = undefined;
    this.lifted.delete(entry);
  }

  private hit(ray: Ray, { model, shape: { building } }: Entry): number | null {
    // Most buildings are ruled out by their distance from the ray, without touching a triangle.
    const { origin, direction, length } = ray;
    const x = building.position.x * 100 - origin.x;
    const y = building.position.y * 100 - origin.y;
    const z = building.position.z * 100 - origin.z;
    const along = x * direction.x + y * direction.y + z * direction.z;
    const reach = model.reach * (1 + Math.abs(building.rise ?? 0));
    if (along < -reach || along > length + reach) return null;
    if (x * x + y * y + z * z - along * along > reach * reach) return null;
    const world = matrixOf(building);
    const local = Ray.Transform(ray, Matrix.Invert(world));
    const { hit, distance } = model.target.intersects(local, false, undefined, false, world, true);
    return hit && distance <= length ? distance : null;
  }

  private build(name: string, { building, turn, overflow }: Shape): Model {
    const { buildingId: kind, pipeTurn, rotation } = building;
    const id = `building-model:${name}`;
    const material = this.material(kind);
    const root = machineGeometry(this.scene, kind, id, material, false, pipeTurn);
    if (kind === 'conveyor')
      positionConveyorExit(this.scene.getMeshByName(`${id}:output-port-front`)!, turn);
    syncJunctionDirections(root, rotation, overflow);

    const body: VertexData[] = [];
    const markers: VertexData[] = [];
    for (const part of root.getChildMeshes<Mesh>()) {
      if (!part.isEnabled()) continue;
      const data = VertexData.ExtractFromMesh(part, true, true);
      data.uvs = null;
      data.transform(part.computeWorldMatrix(true));
      (part.material === material ? body : markers).push(data);
    }
    root.dispose();

    const merged = (parts: VertexData[]) => parts.reduce((all, part) => all.merge(part));

    const shape = merged(body);
    const target = new Mesh(id, this.scene);
    shape.applyToMesh(target);
    target.material = material;
    target.isPickable = false;
    target.setEnabled(false);
    const positions = shape.positions!;
    let reach = 0;
    for (let at = 0; at < positions.length; at += 3)
      reach = Math.max(reach, Math.hypot(positions[at], positions[at + 1], positions[at + 2]));
    const model: Model = {
      body: shape,
      markers: markers.length ? merged(markers) : undefined,
      material,
      target,
      reach,
    };
    this.models.set(name, model);
    return model;
  }

  private material(kind: BuildingView['buildingId']): StandardMaterial {
    let material = this.materials.get(kind);
    if (!material) {
      material = new StandardMaterial(`building:${kind}`, this.scene);
      material.diffuseColor = Color3.FromHexString(buildingColour(kind));
      material.specularColor = Color3.Black();
      this.materials.set(kind, material);
    }
    return material;
  }
}
