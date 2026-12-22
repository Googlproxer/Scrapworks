import type { Camera } from '@babylonjs/core/Cameras/camera';
import { Frustum } from '@babylonjs/core/Maths/math.frustum';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';

/** Whether any part of an entity's model lies inside the camera's view; occlusion is ignored. */
export function entityOnScreen(camera: Camera, root: AbstractMesh): boolean {
  if (!root.isEnabled()) return false;
  const planes = Frustum.GetPlanes(camera.getTransformationMatrix());
  return [root, ...root.getChildMeshes()].some((mesh) => mesh.isInFrustum(planes));
}
