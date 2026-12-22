import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import '@babylonjs/core/Meshes/instancedMesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { machineGeometry } from './machine-geometry';

const MODEL = 'conveyor-model';
const MARKERS = ['input-port-back', 'output-port-front'] as const;

export const conveyorExitMarker = (root: AbstractMesh): AbstractMesh | undefined =>
  root.getChildMeshes(true, (node) => node.name.endsWith(`:${MARKERS[1]}`))[0];

/**
 * One body and one pair of port markers shared by every conveyor. Each belt is a set of instances,
 * so it keeps its own transform, picking and shadow while the draw count stays constant.
 */
export class ConveyorModels {
  private sources?: { body: Mesh; markers: Mesh[]; material: StandardMaterial };

  public constructor(private readonly scene: Scene) {}

  public create(id: string): InstancedMesh {
    const { body, markers } = (this.sources ??= this.build());
    const root = body.createInstance(`entity:${id}`);
    const parts = markers.map((source, index) => {
      const marker = source.createInstance(`${id}:${MARKERS[index]}`);
      marker.parent = root;
      return marker;
    });
    for (const part of [root, ...parts]) {
      part.metadata = { worldEntity: id };
      part.isPickable = true;
    }
    return root;
  }

  public dispose(): void {
    if (!this.sources) return;
    const { body, markers, material } = this.sources;
    for (const mesh of [body, ...markers]) mesh.dispose();
    material.dispose();
    this.sources = undefined;
  }

  private build() {
    const material = new StandardMaterial(MODEL, this.scene);
    material.diffuseColor = Color3.FromHexString('#384a4d');
    material.specularColor = Color3.Black();
    const root = machineGeometry(this.scene, 'conveyor', MODEL, material, false);
    const markers = MARKERS.map((name) => this.scene.getMeshByName(`${MODEL}:${name}`) as Mesh);
    for (const marker of markers) marker.parent = null;
    const body = Mesh.MergeMeshes(root.getChildMeshes<Mesh>(), true, true)!;
    root.dispose();
    body.name = MODEL;
    body.material = material;
    for (const mesh of [body, ...markers]) {
      // Hidden sources still draw their instances. Shadows are set here because instances inherit them.
      mesh.isVisible = false;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
    }
    return { body, markers, material };
  }
}
