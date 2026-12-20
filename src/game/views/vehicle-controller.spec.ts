import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { ActionState } from '@contracts/input';
import type { VehicleView } from '@contracts/vehicle';
import type { WorldView } from '@contracts/world';
import { testScenePorts } from '../../testing/game-ports';
import { reachableVehicle, VehicleController } from './vehicle-controller';
import { WorldFrame } from './world-frame';

class Probe extends VehicleController {
  public late(): void {
    super.onLateUpdate();
  }
}

const pressed: ActionState = { kind: 'button', held: true, pressed: true, released: false };
const north = { x: 0, y: 0, z: 0, w: 1 };

function buggy(id: string, x: number, z: number, driven = false): VehicleView {
  return {
    id,
    model: 'scrap-buggy',
    position: { x, y: 0.8, z },
    rotation: north,
    steer: 0,
    speed: 0,
    driven,
  };
}

function view(vehicles: VehicleView[], player = { x: 0, y: 0, z: 0 }): WorldView {
  return {
    player: { position: player, facing: 0, moving: false, sprinting: false },
    vehicles,
  } as unknown as WorldView;
}

describe('Vehicle controls', () => {
  it('picks the driven vehicle, else the nearest one within reach of the chassis edge', () => {
    // The buggy is 1.5 m wide: its side is 2.25 m from the player at x = 3, within 2.5 m.
    expect(reachableVehicle(view([buggy('far', 6, 0), buggy('near', 3, 0)]))?.id).toBe('near');
    expect(reachableVehicle(view([buggy('far', 6, 0)]))).toBeNull();
    expect(reachableVehicle(view([buggy('near', 3, 0), buggy('seat', 40, 0, true)]))?.id).toBe(
      'seat',
    );
  });

  it('enters, leaves and flips through the vehicle port and claims the shared key', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const calls: string[] = [];
    const frame = new WorldFrame({
      ...testScenePorts(),
      vehicles: {
        enter: (target) => calls.push(`enter ${target}`),
        exit: () => calls.push('exit'),
        recover: (target) => calls.push(`recover ${target}`),
      },
    });
    frame.isCurrent = () => true;
    frame.active = true;
    const probe = new Probe(new TransformNode('scripts', scene), frame);

    const tick = (states: Record<string, ActionState> = {}) => {
      frame.input = { context: 'gameplay', revision: 0, states };
      probe.late();
    };

    try {
      frame.view = view([buggy('vehicle-1', 2, 0)]);
      tick({ recoverVehicle: pressed });
      expect(calls).toEqual([]); // Only the driver flips the buggy.
      tick({ drive: pressed, interact: pressed });
      expect(calls).toEqual(['enter vehicle-1']);
      expect(frame.vehicleHandled).toBe(true);
      tick();
      expect(frame.vehicleHandled).toBe(false);

      frame.view = view([buggy('vehicle-1', 2, 0, true)]);
      tick({ recoverVehicle: pressed });
      tick({ drive: pressed });
      expect(calls).toEqual(['enter vehicle-1', 'recover vehicle-1', 'exit']);

      // Nothing in reach: the key falls through to inspection.
      frame.view = view([buggy('vehicle-1', 9, 0)]);
      tick({ drive: pressed });
      expect(frame.vehicleHandled).toBe(false);
      expect(calls).toHaveLength(3);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
