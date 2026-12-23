import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { BuildingView } from '../../src/contracts/world';

/**
 * Prototype only: replace every building's own meshes with one merged, vertex-coloured mesh per
 * building kind, drawn once with thin instances. Picking, fading and junction arrows are not kept.
 */
export function batchBuildings(
  scene: Scene,
  buildings: readonly BuildingView[],
  meshOf: (id: string) => AbstractMesh | undefined,
): void {
  const material = new StandardMaterial('batched-buildings', scene);
  material.specularColor = Color3.Black();
  material.backFaceCulling = false; // Port markers are single flat faces.
  const kinds = new Map<string, BuildingView[]>();
  for (const building of buildings) {
    const list = kinds.get(building.buildingId);
    if (list) list.push(building);
    else kinds.set(building.buildingId, [building]);
  }
  for (const [kind, list] of kinds) {
    const root = meshOf(list[0]!.id)!;
    root.computeWorldMatrix(true);
    const toRoot = root.getWorldMatrix().clone().invert();
    let merged: VertexData | undefined;
    for (const part of [root, ...root.getChildMeshes()]) {
      if (!part.isEnabled() || !part.getTotalVertices()) continue;
      const source = part.isAnInstance
        ? (part as unknown as { sourceMesh: Mesh }).sourceMesh
        : (part as Mesh);
      const data = VertexData.ExtractFromMesh(source, true, true);
      data.uvs = data.uvs2 = null;
      const count = data.positions!.length / 3;
      const paint = (source.material as StandardMaterial | null)?.diffuseColor ?? Color3.White();
      const colors = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const own = data.colors;
        colors[i * 4] = paint.r * (own?.[i * 4] ?? 1);
        colors[i * 4 + 1] = paint.g * (own?.[i * 4 + 1] ?? 1);
        colors[i * 4 + 2] = paint.b * (own?.[i * 4 + 2] ?? 1);
        colors[i * 4 + 3] = 1;
      }
      data.colors = colors;
      data.transform(part.computeWorldMatrix(true).multiply(toRoot));
      if (merged) merged.merge(data);
      else merged = data;
    }
    const matrices = new Float32Array(list.length * 16);
    for (const [index, building] of list.entries())
      meshOf(building.id)!
        .computeWorldMatrix(true)
        .copyToArray(matrices, index * 16);
    const batch = new Mesh(`batch:${kind}`, scene);
    merged!.applyToMesh(batch);
    batch.material = material;
    batch.metadata = { worldEntity: `batch:${kind}` }; // registers it as a shadow caster
    batch.isPickable = false;
    batch.alwaysSelectAsActiveMesh = true;
    batch.thinInstanceSetBuffer('matrix', matrices, 16, true);
  }
  for (const building of buildings) meshOf(building.id)!.dispose(false, false);
}
