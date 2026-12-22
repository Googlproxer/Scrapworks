import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Scene } from '@babylonjs/core/scene';
import { entityOnScreen } from './entity-on-screen';

describe('entityOnScreen', () => {
  it('follows the camera and counts a model that is only partly in view', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const camera = new ArcRotateCamera('camera', 0, Math.PI / 4, 1200, Vector3.Zero(), scene);
      camera.maxZ = 100_000;
      const near = MeshBuilder.CreateBox('near', { size: 100 }, scene);
      const far = MeshBuilder.CreateBox('far', { size: 100 }, scene);
      far.position.set(0, 0, 9000);
      scene.render();
      expect(entityOnScreen(camera, near)).toBe(true);
      expect(entityOnScreen(camera, far)).toBe(false);

      // One part of the far model reaches into view.
      const part = MeshBuilder.CreateBox('part', { size: 100 }, scene);
      part.parent = far;
      part.position.set(0, 0, -9000);
      scene.render();
      expect(entityOnScreen(camera, far)).toBe(true);
      part.dispose();

      camera.setTarget(far.position.clone());
      scene.render();
      expect(entityOnScreen(camera, near)).toBe(false);
      expect(entityOnScreen(camera, far)).toBe(true);

      far.setEnabled(false);
      expect(entityOnScreen(camera, far)).toBe(false);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
