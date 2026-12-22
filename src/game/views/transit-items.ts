import type { Scene } from '@babylonjs/core/scene';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';

const COLOURS: Readonly<Partial<Record<string, string>>> = {
  plate: '#adc1cd',
  wire: '#e4ba65',
  scrap: '#d4a388',
};

interface ItemBatch {
  readonly mesh: Mesh;
  readonly material: StandardMaterial;
  matrices: Float32Array;
  count: number;
}

/** Every item in transit, drawn as one instanced box per item kind and rewritten each publication. */
export class TransitItems {
  private readonly batches = new Map<string, ItemBatch>();

  public constructor(private readonly scene: Scene) {}

  public begin(): void {
    for (const batch of this.batches.values()) batch.count = 0;
  }

  public add(item: string, position: Vector3): void {
    const batch = this.batches.get(item) ?? this.create(item);
    const at = batch.count * 16;
    if (at === batch.matrices.length) {
      const matrices = new Float32Array(batch.matrices.length * 2);
      matrices.set(batch.matrices);
      batch.matrices = matrices;
      batch.mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
    }
    const { matrices } = batch;
    matrices[at] = item === 'plate' ? 1.3 : 0.7;
    matrices[at + 5] = item === 'wire' ? 1.5 : 0.5;
    matrices[at + 10] = matrices[at + 15] = 1;
    matrices[at + 12] = position.x;
    matrices[at + 13] = position.y;
    matrices[at + 14] = position.z;
    batch.count++;
  }

  public end(): void {
    for (const { mesh, count } of this.batches.values()) {
      mesh.thinInstanceCount = count;
      // With no instances Babylon would draw the source box itself.
      mesh.setEnabled(count > 0);
      if (count) mesh.thinInstanceBufferUpdated('matrix');
    }
  }

  public dispose(): void {
    for (const { mesh, material } of this.batches.values()) {
      mesh.dispose();
      material.dispose();
    }
    this.batches.clear();
  }

  private create(item: string): ItemBatch {
    const mesh = MeshBuilder.CreateBox(
      `transit:${item}`,
      { width: 22, height: 14, depth: 22 },
      this.scene,
    );
    const material = new StandardMaterial(`transit-material:${item}`, this.scene);
    material.diffuseColor = Color3.FromHexString(COLOURS[item] ?? '#87c5ae');
    material.specularColor = Color3.Black();
    mesh.material = material;
    mesh.isPickable = false;
    // Items are spread across the map, so one shared bounding box would rarely cull anything.
    mesh.alwaysSelectAsActiveMesh = true;
    const batch = { mesh, material, matrices: new Float32Array(16 * 16), count: 0 };
    mesh.thinInstanceSetBuffer('matrix', batch.matrices, 16, false);
    this.batches.set(item, batch);
    return batch;
  }
}
