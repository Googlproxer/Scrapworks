import { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';

/**
 * Draw this many of a mesh's thin instances, or hide it when there are none. A material prepared
 * while its mesh had none, as loading on bare land does, ignores the colour of each instance until
 * it is told to look at the mesh again.
 */
export function showInstances(mesh: Mesh, count: number): void {
  const appeared = count > 0 && !mesh.hasThinInstances;
  mesh.thinInstanceCount = count;
  mesh.setEnabled(count > 0);
  if (appeared) mesh.material?.markAsDirty(Material.AttributesDirtyFlag);
}
