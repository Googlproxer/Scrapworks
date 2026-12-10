import type { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { fromEvent, Subscription } from 'rxjs';

const flightKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ']);
const pitchLimit = Math.PI / 2 - 0.001;

/** A viewport-owned camera with direct flight controls in scene centimetres. */
export class FreeCam {
  public readonly camera: TargetCamera;
  private controls?: Subscription;
  private readonly held = new Set<string>();
  private readonly forward: Vector3;
  private readonly direction = new Vector3();
  private readonly movement = new Vector3();
  private speed = 1600;

  public constructor(
    orbit: ArcRotateCamera,
    private readonly canvas: HTMLCanvasElement,
  ) {
    const scene = orbit.getScene();
    orbit.getViewMatrix(true);
    const camera = new TargetCamera('Free Cam', orbit.globalPosition.clone(), scene, false);
    Quaternion.FromRotationMatrix(orbit.getWorldMatrix()).toEulerAnglesToRef(camera.rotation);
    camera.fov = orbit.fov;
    camera.fovMode = orbit.fovMode;
    camera.minZ = orbit.minZ;
    camera.maxZ = orbit.maxZ;
    camera.layerMask = orbit.layerMask;
    camera.viewport = orbit.viewport.clone();
    this.camera = camera;
    this.forward = Vector3.Forward(scene.useRightHandedSystem);
  }

  public setInputActive(active: boolean): void {
    if (active === !!this.controls) return;
    const canvas = this.canvas;
    const document = canvas.ownerDocument;
    if (!active) {
      this.controls?.unsubscribe();
      this.controls = undefined;
      this.held.clear();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      return;
    }

    const controls = new Subscription();
    this.controls = controls;
    controls.add(
      fromEvent<KeyboardEvent>(canvas, 'keydown', { capture: true }).subscribe((event) => {
        if (event.code === 'Escape' || event.code === 'Tab') {
          if (event.code === 'Escape' && document.pointerLockElement === canvas)
            document.exitPointerLock();
          // Keep focus traversal and pointer release out of the gameplay shortcuts.
          event.stopImmediatePropagation();
          return;
        }
        if (!flightKeys.has(event.code) || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        if (!event.repeat) this.held.add(event.code);
      }),
    );
    controls.add(
      fromEvent<KeyboardEvent>(canvas, 'keyup').subscribe((event) => {
        this.held.delete(event.code);
      }),
    );
    controls.add(
      fromEvent<MouseEvent>(canvas, 'mousemove').subscribe((event) => {
        const rotation = this.camera.rotation;
        const handedness = this.camera.getScene().useRightHandedSystem ? -1 : 1;
        rotation.y += event.movementX * 0.002 * handedness;
        rotation.x = Math.max(
          -pitchLimit,
          Math.min(pitchLimit, rotation.x + event.movementY * 0.002 * handedness),
        );
      }),
    );
    controls.add(
      fromEvent<WheelEvent>(canvas, 'wheel', { passive: false }).subscribe((event) => {
        const units = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100;
        this.speed = Math.max(200, Math.min(16000, this.speed * 1.25 ** (-event.deltaY / units)));
        event.preventDefault();
      }),
    );
    controls.add(fromEvent<MouseEvent>(canvas, 'click').subscribe(() => this.lockPointer()));
  }

  public lockPointer(): void {
    const canvas = this.canvas;
    const document = canvas.ownerDocument;
    if (!this.controls || document.pointerLockElement) return;
    // Mouse aim over the viewport also works when pointer lock is unavailable or released.
    void canvas
      .requestPointerLock?.()
      ?.then(() => {
        if (!this.controls && document.pointerLockElement === canvas) document.exitPointerLock();
      })
      .catch(() => undefined);
  }

  public update(seconds: number): void {
    const axis = (positive: string, negative: string) =>
      Number(this.held.has(positive)) - Number(this.held.has(negative));

    this.movement.set(axis('KeyD', 'KeyA'), axis('KeyE', 'KeyQ'), axis('KeyW', 'KeyS'));
    if (!this.movement.lengthSquared()) return;
    const { x, y, z } = this.movement;
    this.camera.getDirectionToRef(this.forward, this.direction);
    this.direction.scaleInPlace(z);
    const right = this.camera.getDirection(Vector3.Right());
    this.direction.addInPlace(right.scaleInPlace(x));
    this.direction.y += y;
    this.camera.position.addInPlace(this.direction.normalize().scaleInPlace(this.speed * seconds));
  }

  public dispose(): void {
    this.setInputActive(false);
    this.camera.dispose();
  }
}
