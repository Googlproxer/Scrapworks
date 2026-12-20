import '@babylonjs/core/Culling/ray';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { worldFixture } from '../../../tests/support/world-fixture';
import { testScenePorts } from '../../testing/game-ports';
import { SelectionController } from './selection-controller';
import { WorldFrame } from './world-frame';

class Probe extends SelectionController {
  public late(): void {
    super.onLateUpdate();
  }
}

describe('Selection cursor', () => {
  it('turns the cursor cell red in deconstruct mode and back afterwards', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    new FreeCamera('camera', new Vector3(0, 1000, 0), scene);
    const frame = new WorldFrame(testScenePorts());
    frame.isCurrent = () => true;
    frame.active = true;
    const probe = new Probe(new TransformNode('scripts', scene), worldFixture(), frame);
    const material = scene.getMaterialByName('selection') as StandardMaterial;
    try {
      probe.late();
      const normal = material.diffuseColor.clone();
      frame.deconstructing = true;
      probe.late();
      expect(material.diffuseColor.equals(Color3.FromHexString('#e8574a'))).toBe(true);
      expect(material.emissiveColor.equals(material.diffuseColor)).toBe(true);
      frame.deconstructing = false;
      probe.late();
      expect(material.diffuseColor.equals(normal)).toBe(true);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
