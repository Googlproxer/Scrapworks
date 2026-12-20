import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { BehaviorSubject } from 'rxjs';
import type { DeconstructionFeedback } from '@contracts/game-client';
import type { ActionState } from '@contracts/input';
import type { BuildingView, WorldView } from '@contracts/world';
import { makeBuilding } from '@simulation/construction';
import { worldFixture } from '../../../tests/support/world-fixture';
import { testScenePorts } from '../../testing/game-ports';
import { DeconstructionController } from './deconstruction-controller';
import type { SelectionController } from './selection-controller';
import { WorldFrame } from './world-frame';

class Probe extends DeconstructionController {
  public update(): void {
    super.onUpdate();
  }

  public late(): void {
    super.onLateUpdate();
  }
}

const pressed: ActionState = { kind: 'button', held: true, pressed: true, released: false };

describe('Deconstruct mode presentation', () => {
  it('toggles like build mode, tints the target and hands reachable clicks to the application', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const definition = worldFixture();
    const building: BuildingView = makeBuilding(
      definition,
      'recycler-1',
      'recycler',
      { column: 8, row: 12 },
      0,
    );
    const view = {
      player: { position: { ...building.position }, facing: 0, moving: false, sprinting: false },
      buildings: [building],
    } as unknown as WorldView;
    const removed: string[] = [];
    const feedback = new BehaviorSubject<DeconstructionFeedback | null>(null);
    const frame = new WorldFrame({
      ...testScenePorts(),
      deconstruction: { remove: (target) => removed.push(target) },
      deconstructionFeedback: feedback,
    });
    frame.isCurrent = () => true;
    frame.active = true;
    frame.view = view;
    const part = MeshBuilder.CreateBox('recycler-1:body', { size: 100 }, scene);
    part.metadata = { worldEntity: 'recycler-1' };
    const selection = { entity: null as string | null } as SelectionController;
    const probe = new Probe(new TransformNode('scripts', scene), definition, selection, frame);

    const tick = (states: Record<string, ActionState> = {}) => {
      frame.input = { context: 'gameplay', revision: 0, states };
      probe.update();
      probe.late();
    };

    try {
      selection.entity = 'recycler-1';
      tick({ confirm: pressed });
      expect(removed).toEqual([]); // Off by default: clicks only inspect.
      expect(feedback.value).toBeNull();

      tick({ deconstruct: pressed });
      expect(frame.deconstructing).toBe(true);
      expect(feedback.value).toEqual({
        target: 'recycler-1',
        buildingId: 'recycler',
        reachable: true,
      });
      expect(part.renderOverlay).toBe(true);

      tick({ confirm: pressed });
      expect(removed).toEqual(['recycler-1']);

      // Out of reach: amber tint, the caption explains, and clicks do nothing.
      frame.view = {
        ...view,
        player: { ...view.player, position: { x: 40, y: 0, z: 40 } },
      } as WorldView;
      tick({ confirm: pressed });
      expect(removed).toEqual(['recycler-1']);
      expect(feedback.value?.reachable).toBe(false);
      expect(part.renderOverlay).toBe(true);

      selection.entity = null;
      tick();
      expect(feedback.value).toEqual({ target: null, buildingId: null, reachable: false });
      expect(part.renderOverlay).toBe(false);

      // The key toggles the mode off again; build mode, Cancel and UI ownership also leave it.
      tick({ deconstruct: pressed });
      expect(frame.deconstructing).toBe(false);
      expect(feedback.value).toBeNull();
      for (const exit of ['build', 'cancel']) {
        tick({ deconstruct: pressed });
        expect(frame.deconstructing).toBe(true);
        tick({ [exit]: pressed });
        expect(frame.deconstructing).toBe(false);
        expect(feedback.value).toBeNull();
      }
      tick({ deconstruct: pressed });
      frame.active = false;
      tick();
      expect(frame.deconstructing).toBe(false);
      frame.active = true;
      tick();
      expect(frame.deconstructing).toBe(false);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
