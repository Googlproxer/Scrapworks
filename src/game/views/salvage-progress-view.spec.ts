import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import type { WorldView } from '@contracts/world';
import { SalvageProgressView } from './salvage-progress-view';
import { WorldFrame } from './world-frame';
import { testScenePorts } from '../../testing/game-ports';

class Probe extends SalvageProgressView {
  public late(): void {
    super.onLateUpdate();
  }
}

const viewWith = (salvage: { target: string; remaining: number } | null): WorldView =>
  ({ opening: { tool: null, state: { salvage } } }) as unknown as WorldView;

describe('Salvage progress presentation', () => {
  it('shows a track above the salvaged deposit only while a cycle runs', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      frame = new WorldFrame(testScenePorts());
    frame.isCurrent = () => true;
    const deposit = MeshBuilder.CreateBox('entity:scrap-1', { size: 100 }, scene);
    deposit.position.set(300, 50, -200);
    const probe = new Probe(new TransformNode('salvage', scene), frame);
    const root = scene.getTransformNodeByName('salvage-progress')!;
    const fill = scene.getMeshByName('salvage-progress-fill')!;
    try {
      frame.view = viewWith(null);
      probe.late();
      expect(root.isEnabled()).toBe(false);

      frame.view = viewWith({ target: 'scrap-1', remaining: 1.5 });
      probe.late();
      expect(root.isEnabled()).toBe(true);
      expect(root.position.x).toBe(300);
      expect(root.position.z).toBe(-200);
      expect(root.position.y).toBeGreaterThan(100);
      const half = Math.max(
        ...fill.getVerticesData(VertexBuffer.PositionKind)!.filter((_, i) => i % 3 === 0),
      );

      frame.view = viewWith({ target: 'scrap-1', remaining: 0.3 });
      probe.late();
      const later = Math.max(
        ...fill.getVerticesData(VertexBuffer.PositionKind)!.filter((_, i) => i % 3 === 0),
      );
      expect(later).toBeGreaterThan(half);

      frame.view = viewWith(null);
      probe.late();
      expect(root.isEnabled()).toBe(false);
      probe.dispose();
      expect(scene.getMeshByName('salvage-progress-fill')).toBeNull();
      expect(scene.getTransformNodeByName('salvage-progress')).toBeNull();
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
