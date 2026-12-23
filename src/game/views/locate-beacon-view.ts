import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { BuildingBatches } from './building-batches';
import type { WorldFrame } from './world-frame';

/** Scene centimetres. */
const MARKER = 64;
const LIFT = 24;
const SHADOW = 4;
/** The ground arrow circles the player at this radius, clear of the character's feet. */
const POINTER_RADIUS = 120;
const POINTER_LENGTH = 84;

const KIT = {
  deepShadow: Color3.FromHexString('#091D2C'),
  navy: Color3.FromHexString('#142C40'),
  coral: Color3.FromHexString('#F08A65'),
};

type Polygon = readonly [Color3, readonly [number, number][]];

/** Convex polygons in painter's order, laid in the XY plane or, flat, in the XZ plane. */
function vertices(polygons: readonly Polygon[], flat = false): VertexData {
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  for (const [color, points] of polygons) {
    const start = positions.length / 3;
    for (const [x, y] of points) {
      positions.push(x, flat ? 0 : y, flat ? y : 0);
      colors.push(color.r, color.g, color.b, 1);
    }
    for (let i = 1; i < points.length - 1; i++) indices.push(start, start + i, start + i + 1);
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = positions.map((_, index) => (index % 3 === (flat ? 1 : 2) ? (flat ? 1 : -1) : 0));
  return data;
}

/** A downward chevron, clipped like the alert plate, with its deep-shadow offset. */
function chevron(): VertexData {
  const half = MARKER / 2;

  const shape = (dx: number, dy: number, inset: number): [number, number][] => [
    [dx, dy + LIFT + inset * 1.4],
    [dx + half - inset, dy + LIFT + MARKER - inset],
    [dx - half + inset, dy + LIFT + MARKER - inset],
  ];

  return vertices([
    [KIT.deepShadow, shape(SHADOW, -SHADOW, 0)],
    [KIT.navy, shape(0, 0, 0)],
    [KIT.coral, shape(0, 0, 5)],
  ]);
}

/** A flat arrowhead pointing along +Z, starting at the pointer radius. */
function arrow(): VertexData {
  const half = POINTER_LENGTH * 0.45;

  const shape = (dx: number, dz: number, inset: number): [number, number][] => [
    [dx, dz + POINTER_RADIUS + POINTER_LENGTH - inset * 1.4],
    [dx + half - inset, dz + POINTER_RADIUS + inset],
    [dx, dz + POINTER_RADIUS + POINTER_LENGTH * 0.3 + inset],
    [dx - half + inset, dz + POINTER_RADIUS + inset],
  ];

  return vertices(
    [
      [KIT.deepShadow, shape(SHADOW, -SHADOW, 0)],
      [KIT.navy, shape(0, 0, 0)],
      [KIT.coral, shape(0, 0, 5)],
    ],
    true,
  );
}

/**
 * Marks the building the player chose to find from the problems list. A coral chevron
 * floats over it, and a flat coral arrow circles the player's feet pointing toward it, so
 * the way is clear even while the building is off screen under the overhead camera.
 */
export class LocateBeaconView extends PresentationBehavior {
  private readonly root: TransformNode;
  private readonly pointerRoot: TransformNode;
  private readonly marker: Mesh;
  private readonly pointer: Mesh;
  private readonly material: StandardMaterial;
  private target: string | null = null;
  private top = 0;

  public constructor(
    node: TransformNode,
    private readonly frame: WorldFrame,
    private readonly player?: TransformNode,
    private readonly batches?: BuildingBatches,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'LocateBeaconView');
    this.material = new StandardMaterial('locate-beacon', this.scene);
    this.material.disableLighting = true;
    this.material.emissiveColor = Color3.White();
    this.material.backFaceCulling = false;
    this.material.disableDepthWrite = true;
    this.root = new TransformNode('locate-beacon', this.scene);
    // Turns about the vertical axis only, so the chevron stays upright as the camera moves.
    this.root.billboardMode = TransformNode.BILLBOARDMODE_Y;
    this.marker = this.layer('locate-beacon-marker', this.root);
    chevron().applyToMesh(this.marker);
    this.pointerRoot = new TransformNode('locate-pointer', this.scene);
    this.pointer = this.layer('locate-pointer-arrow', this.pointerRoot);
    arrow().applyToMesh(this.pointer);
    this.root.setEnabled(false);
    this.pointerRoot.setEnabled(false);
  }

  private layer(name: string, parent: TransformNode): Mesh {
    const mesh = new Mesh(name, this.scene, parent);
    mesh.material = this.material;
    mesh.useVertexColors = true;
    mesh.isPickable = false;
    // A later rendering group clears depth, so terrain and buildings never hide the marks.
    mesh.renderingGroupId = 2;
    return mesh;
  }

  protected override onLateUpdate(): void {
    const target = this.frame.isCurrent() ? (this.frame.options.located?.() ?? null) : null;
    const centre = target ? this.centreOf(target) : undefined;
    if (!target || !centre) {
      this.root.setEnabled(false);
      this.pointerRoot.setEnabled(false);
      this.target = null;
      return;
    }
    if (target !== this.target) {
      this.target = target;
      this.top =
        this.batches?.bounds(target)?.boundingBox.maximumWorld.y ??
        this.entityMesh(target)!.getHierarchyBoundingVectors(true).max.y;
    }
    this.root.position.set(centre.x, this.top, centre.z);
    this.root.setEnabled(true);
    const view = this.frame.view?.player.position;
    const feet =
      this.player?.getAbsolutePosition() ??
      (view && { x: view.x * 100, y: view.y * 100, z: view.z * 100 });
    if (!feet) {
      this.pointerRoot.setEnabled(false);
      return;
    }
    this.pointerRoot.position.set(feet.x, feet.y + 6, feet.z);
    this.pointerRoot.rotation.y = Math.atan2(centre.x - feet.x, centre.z - feet.z);
    this.pointerRoot.setEnabled(true);
  }

  private centreOf(id: string): Vector3 | undefined {
    const position = this.batches?.get(id)?.position;
    if (position) return new Vector3(position.x * 100, position.y * 100, position.z * 100);
    return this.entityMesh(id)?.getAbsolutePosition();
  }

  private entityMesh(id: string): AbstractMesh | null {
    return this.scene.getMeshByName(`entity:${id}`);
  }

  protected override onDestroy(): void {
    this.marker.dispose();
    this.pointer.dispose();
    this.material.dispose();
    this.pointerRoot.dispose();
    this.root.dispose();
  }
}
