import type { Scene } from '@babylonjs/core/scene';
import type { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';

/**
 * Many small line shapes in one mesh, so the draw count does not grow with the factory. Every shape
 * has the same number of points and the same strokes; a removed shape collapses to a single point.
 */
export class LineBatch {
  private readonly slots = new Map<string, number>();
  private readonly free: number[] = [];
  private positions = new Float32Array(0);
  private colors = new Float32Array(0);
  private capacity = 0;
  private used = 0;
  private mesh?: LinesMesh;
  private moved = false;
  private recoloured = false;

  public constructor(
    private readonly name: string,
    private readonly scene: Scene,
    private readonly points: number,
    /** Pairs of point indices, one pair per stroke. */
    private readonly strokes: readonly number[],
  ) {}

  public set(id: string, points: readonly Vector3[], color: Color3): void {
    let slot = this.slots.get(id);
    if (slot === undefined) {
      slot = this.free.pop() ?? this.used++;
      if (slot >= this.capacity) this.grow();
      this.slots.set(id, slot);
    }
    let at = slot * this.points * 3;
    for (const point of points) {
      this.positions[at++] = point.x;
      this.positions[at++] = point.y;
      this.positions[at++] = point.z;
    }
    this.moved = true;
    this.recolour(id, color);
  }

  public recolour(id: string, color: Color3): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    const start = slot * this.points * 4;
    for (let at = start; at < start + this.points * 4; at += 4) {
      this.colors[at] = color.r;
      this.colors[at + 1] = color.g;
      this.colors[at + 2] = color.b;
      this.colors[at + 3] = 1;
    }
    this.recoloured = true;
  }

  public remove(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.slots.delete(id);
    this.free.push(slot);
    this.positions.fill(0, slot * this.points * 3, (slot + 1) * this.points * 3);
    this.moved = true;
  }

  /** Upload what changed since the last call. */
  public flush(): void {
    if (!this.slots.size) {
      this.dispose();
      return;
    }
    if (!this.mesh) this.build();
    else {
      if (this.moved) this.mesh.updateVerticesData('position', this.positions);
      if (this.recoloured) this.mesh.updateVerticesData('color', this.colors);
    }
    this.moved = this.recoloured = false;
  }

  public dispose(): void {
    this.mesh?.dispose();
    this.mesh = undefined;
    this.slots.clear();
    this.free.length = this.used = this.capacity = 0;
    this.positions = new Float32Array(0);
    this.colors = new Float32Array(0);
    this.moved = this.recoloured = false;
  }

  private grow(): void {
    this.capacity = Math.max(16, this.capacity * 2);
    const positions = new Float32Array(this.capacity * this.points * 3);
    const colors = new Float32Array(this.capacity * this.points * 4);
    positions.set(this.positions);
    colors.set(this.colors);
    this.positions = positions;
    this.colors = colors;
    this.mesh?.dispose();
    this.mesh = undefined;
  }

  private build(): void {
    const indices = new Uint32Array(this.capacity * this.strokes.length);
    for (let slot = 0, at = 0; slot < this.capacity; slot++)
      for (const point of this.strokes) indices[at++] = slot * this.points + point;
    const data = new VertexData();
    data.positions = this.positions;
    data.colors = this.colors;
    data.indices = indices;
    const mesh = new LinesMesh(this.name, this.scene, null, undefined, undefined, true, false);
    data.applyToMesh(mesh, true);
    mesh.isPickable = false;
    // Shapes are spread across the map, so one shared bounding box would rarely cull anything.
    mesh.alwaysSelectAsActiveMesh = true;
    this.mesh = mesh;
  }
}
