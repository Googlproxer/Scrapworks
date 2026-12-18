import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { LocateBeaconView } from './locate-beacon-view';
import { WorldFrame } from './world-frame';
import { testScenePorts } from '../../testing/game-ports';

class Probe extends LocateBeaconView {
  public late(): void {
    super.onLateUpdate();
  }
}

describe('Locate beacon presentation', () => {
  it('marks the located building and hides when nothing is located', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    let located: string | null = null;
    const frame = new WorldFrame({ ...testScenePorts(), located: () => located });
    frame.isCurrent = () => true;
    const machine = MeshBuilder.CreateBox('entity:recycler-1', { size: 200 }, scene);
    machine.position.set(-400, 100, 600);
    const player = new TransformNode('player', scene);
    const probe = new Probe(new TransformNode('beacon', scene), frame, player);
    const root = scene.getTransformNodeByName('locate-beacon')!;
    try {
      probe.late();
      expect(root.isEnabled()).toBe(false);

      located = 'recycler-1';
      probe.late();
      expect(root.isEnabled()).toBe(true);
      expect(root.position.x).toBe(-400);
      expect(root.position.z).toBe(600);
      expect(root.position.y).toBe(200);
      expect(scene.getMeshByName('locate-beacon-marker')!.renderingGroupId).toBeGreaterThan(0);
      // The ground arrow at the player's feet turns toward the building.
      const pointer = scene.getTransformNodeByName('locate-pointer')!;
      expect(pointer.isEnabled()).toBe(true);
      expect(pointer.position.x).toBe(0);
      expect(pointer.rotation.y).toBeCloseTo(Math.atan2(-400, 600));

      located = 'missing';
      probe.late();
      expect(root.isEnabled()).toBe(false);

      located = null;
      probe.late();
      expect(root.isEnabled()).toBe(false);
      probe.dispose();
      expect(scene.getMeshByName('locate-pointer-arrow')).toBeNull();
      expect(scene.getTransformNodeByName('locate-beacon')).toBeNull();
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
