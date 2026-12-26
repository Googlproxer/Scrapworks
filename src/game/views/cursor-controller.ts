import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

/**
 * Points at the world with a controller. The aim stick moves a cursor over the current view until
 * the camera toggle hands it to the orbit; a driver's stick always turns the camera.
 */
export class CursorController extends PresentationBehavior {
  public constructor(
    node: TransformNode,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'CursorController');
  }

  protected override onUpdate(): void {
    const { controller, input, seconds, active, view } = this.frame;
    this.frame.aiming = false;
    if (!controller) return;
    const { cursor, width, height } = controller;
    const driving = !!view?.vehicles?.some((vehicle) => vehicle.driven);
    if (active && !driving) {
      if (actionPressed(input, 'toggleCamera')) cursor.cameraMode = !cursor.cameraMode;
      const aim = input.states['aim'];
      if (!cursor.cameraMode && aim?.kind === 'vector2' && (aim.value.x || aim.value.y)) {
        this.frame.aiming = true;
        cursor.move(aim.value, seconds, width, height);
      }
    }
    this.frame.pointer = driving
      ? { x: width / 2, y: height / 2 }
      : { x: cursor.x * width, y: cursor.y * height };
  }
}
