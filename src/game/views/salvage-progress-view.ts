import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { salvageProgress } from '@content/opening';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

/** Scene centimetres. The bar reads like the UI kit's progress track at gameplay distance. */
const WIDTH = 120;
const HEIGHT = 22;
const RIM = 4;
const CUT = 6;
const SHADOW = 3;
const LIFT = 45;

const KIT = {
  deepShadow: Color3.FromHexString('#091D2C'),
  navy: Color3.FromHexString('#142C40'),
  line: Color3.FromHexString('#627E90'),
  recess: Color3.FromHexString('#20394C'),
  leaf: Color3.FromHexString('#8FA653'),
};

type Face = (left: number, bottom: number, right: number, top: number, color: Color3) => void;

/** Fan-triangulate the convex chamfered rectangles in painter's order. */
function plates(draw: (face: Face) => void): VertexData {
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  draw((left, bottom, right, top, color) => {
    const cut = Math.min(CUT, (right - left) / 2, (top - bottom) / 2);
    const start = positions.length / 3;
    // Clipped lower-left and upper-right corners, as on the kit's track.
    for (const [x, y] of [
      [left + cut, bottom],
      [right, bottom],
      [right, top - cut],
      [right - cut, top],
      [left, top],
      [left, bottom + cut],
    ]) {
      positions.push(x, y, 0);
      colors.push(color.r, color.g, color.b, 1);
    }
    for (let i = 1; i < 5; i++) indices.push(start, start + i, start + i + 1);
  });
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = positions.map((_, index) => (index % 3 === 2 ? -1 : 0));
  return data;
}

/**
 * A progress track above the deposit or pile being salvaged, shown only while a salvage
 * cycle runs. Salvage is frequent early and rare once automation takes over, so it stays
 * out of the HUD and appears where the player is already looking.
 */
export class SalvageProgressView extends PresentationBehavior {
  private readonly root: TransformNode;
  private readonly track: Mesh;
  private readonly fill: Mesh;
  private readonly material: StandardMaterial;
  private target: string | null = null;
  private top = 0;
  private shown = -1;

  public constructor(
    node: TransformNode,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'SalvageProgressView');
    this.root = new TransformNode('salvage-progress', this.scene);
    this.root.billboardMode = TransformNode.BILLBOARDMODE_ALL;
    this.material = new StandardMaterial('salvage-progress', this.scene);
    this.material.disableLighting = true;
    this.material.emissiveColor = Color3.White();
    this.material.backFaceCulling = false;
    this.material.disableDepthWrite = true;
    this.track = this.layer('salvage-progress-track', 1);
    plates((face) => {
      const [x, y] = [WIDTH / 2, HEIGHT / 2];
      face(-x + SHADOW, -y - SHADOW, x + SHADOW, y - SHADOW, KIT.deepShadow);
      face(-x, -y, x, y, KIT.line);
      face(-x + 2, -y + 2, x - 2, y - 2, KIT.navy);
      face(-x + RIM, -y + RIM, x - RIM, y - RIM, KIT.recess);
    }).applyToMesh(this.track);
    this.fill = this.layer('salvage-progress-fill', 2);
    this.root.setEnabled(false);
  }

  private layer(name: string, group: number): Mesh {
    const mesh = new Mesh(name, this.scene, this.root);
    mesh.material = this.material;
    mesh.useVertexColors = true;
    mesh.isPickable = false;
    // Later groups clear depth, so the bar is never hidden inside the deposit's mesh.
    mesh.renderingGroupId = group;
    return mesh;
  }

  protected override onLateUpdate(): void {
    const view = this.frame.view;
    const target = view?.opening?.state.salvage?.target ?? null;
    const progress = salvageProgress(view?.opening);
    if (!this.frame.isCurrent() || !target || progress === null) {
      this.root.setEnabled(false);
      this.target = null;
      return;
    }
    const mesh =
      this.scene.getMeshByName(`entity:${target}`) ?? this.scene.getMeshByName(`ground:${target}`);
    if (!mesh) {
      this.root.setEnabled(false);
      return;
    }
    if (target !== this.target) {
      this.target = target;
      this.top = mesh.getHierarchyBoundingVectors(true).max.y;
    }
    const centre = mesh.getAbsolutePosition();
    this.root.position.set(centre.x, this.top + LIFT, centre.z);
    this.setFill(progress);
    this.root.setEnabled(true);
  }

  private setFill(progress: number): void {
    // Whole-centimetre steps avoid rebuilding the fill for sub-pixel changes.
    const inner = WIDTH - RIM * 2 - 2;
    const width = Math.round(inner * progress);
    if (width === this.shown) return;
    this.shown = width;
    const left = -WIDTH / 2 + RIM + 1;
    const y = HEIGHT / 2 - RIM - 1;
    this.fill.setEnabled(width > 0);
    if (width > 0)
      plates((face) => face(left, -y, left + width, y, KIT.leaf)).applyToMesh(this.fill);
  }

  protected override onDestroy(): void {
    this.track.dispose();
    this.fill.dispose();
    this.material.dispose();
    this.root.dispose();
  }
}
