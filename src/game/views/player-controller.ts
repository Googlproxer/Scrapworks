import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { ActionFrame } from '@contracts/input';
import type { DriveInput } from '@contracts/vehicle';
import { actionHeld } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { CameraController } from './camera-controller';
import type { WorldFrame } from './world-frame';

export class PlayerController extends PresentationBehavior {
  public constructor(
    node: TransformNode,
    private readonly frame: WorldFrame,
    private readonly camera: CameraController,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'PlayerController');
  }

  private axis(input: ActionFrame): { x: number; y: number } {
    const action = input.states['move'];
    return action?.kind === 'vector2' ? action.value : { x: 0, y: 0 };
  }

  public movement(input: ActionFrame): { x: number; z: number } {
    return this.camera.projectMovement(this.axis(input));
  }

  /** While seated, the move keys drive in the vehicle's own frame: W/S throttle, A/D steer. */
  public drive(input: ActionFrame): DriveInput {
    const { x, y } = this.axis(input);
    return { throttle: Math.max(-1, Math.min(1, y)), steer: Math.max(-1, Math.min(1, x)) };
  }

  protected override onUpdate(): void {
    const driving = !!this.frame.view?.vehicles?.some((vehicle) => vehicle.driven);
    this.frame.movement = !this.frame.active
      ? { x: 0, z: 0 }
      : driving
        ? { x: 0, z: 0, drive: this.drive(this.frame.input) }
        : this.movement(this.frame.input);
    this.frame.sprint = !driving && this.frame.active && actionHeld(this.frame.input, 'sprint');
  }
}
