import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { ActionFrame } from '@contracts/input';
import type { WorldDefinition } from '@contracts/world';
import { metresToScene } from '@core/world-grid';
import { vehicleHeading } from '@content/vehicles';
import { actionHeld } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { BuildingBatches } from './building-batches';
import type { WorldFrame } from './world-frame';

export class CameraController extends PresentationBehavior {
  public readonly camera: ArcRotateCamera;
  /** What stands between the camera and the player, and how to show it again. */
  private faded?: { target: AbstractMesh | string; mesh: AbstractMesh; restore: () => void };
  /** Alpha the drive follow last set; any other change came from the player's orbit. */
  private followedAlpha?: number;
  /** Seconds since the player last orbited by hand; the drive follow waits for a pause. */
  private sinceOrbit = Infinity;
  /** World the camera has already framed; a new one starts at its player instead of easing over. */
  private framedGeneration?: number;

  public constructor(
    node: TransformNode,
    private readonly player: TransformNode,
    private readonly frame: WorldFrame,
    definition: WorldDefinition,
    private readonly batches?: BuildingBatches,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'CameraController');
    const scene = node.getScene();
    const camera = scene.activeCamera;
    if (!(camera instanceof ArcRotateCamera))
      throw new Error(
        `Game requires an authored ArcRotateCamera; received ${camera?.getClassName() ?? 'no active camera'}.`,
      );
    this.camera = camera;
    camera.lowerBetaLimit = Math.PI / 9;
    camera.upperBetaLimit = (Math.PI * 5) / 12;
    camera.lowerRadiusLimit = 600;
    camera.upperRadiusLimit = definition.landscape ? 4800 : 2400;
    const { columns, rows, metresPerCell } = definition.grid;
    const { x: width, z: depth } = metresToScene({
      x: columns * metresPerCell,
      y: 0,
      z: rows * metresPerCell,
    });
    // Cover the map from its opposite corners with room to pull back for an overview.
    camera.maxZ = Math.max(
      camera.maxZ,
      definition.landscape ? 12500 : 10000,
      2 * Math.hypot(width, depth) + camera.upperRadiusLimit,
    );
    camera.allowUpsideDown = false;
    camera.inputs.removeByType('ArcRotateCameraKeyboardMoveInput');
    camera.movement.input.inputMap = [
      { source: 'pointer', button: 2, interaction: 'rotate' },
      { source: 'wheel', interaction: 'zoom' },
    ];
    const pointers = camera.inputs.attached['pointers'];
    if (pointers && 'buttons' in pointers) (pointers as { buttons: number[] }).buttons = [2];
    camera.panningSensibility = 0;
  }

  protected override onUpdate(): void {
    if (this.frame.active) this.controls(this.frame.input, this.frame.seconds);
  }

  protected override onLateUpdate(): void {
    if (this.frame.view) this.follow(this.frame.seconds);
  }

  public projectMovement(value: { x: number; y: number }): { x: number; z: number } {
    // Current orbit angles include this frame's controller changes before Babylon updates its matrix.
    const forward = new Vector3(-Math.cos(this.camera.alpha), 0, -Math.sin(this.camera.alpha));
    const right = new Vector3(forward.z, 0, -forward.x);
    return {
      x: forward.x * value.y + right.x * value.x,
      z: forward.z * value.y + right.z * value.x,
    };
  }

  public controls(frame: ActionFrame, seconds: number): void {
    const orbit = frame.states['orbit'];
    if (orbit?.kind === 'vector2' && !this.frame.aiming) {
      if (orbit.value.x || orbit.value.y) this.sinceOrbit = 0;
      this.camera.alpha -= orbit.value.x * seconds * 1.8;
      this.camera.beta -= orbit.value.y * seconds * 1.2;
    }
    this.camera.radius +=
      ((actionHeld(frame, 'zoomOut') ? 1 : 0) - (actionHeld(frame, 'zoomIn') ? 1 : 0)) *
      seconds *
      700;
    this.camera.radius = Math.max(
      600,
      Math.min(this.camera.upperRadiusLimit ?? 2400, this.camera.radius),
    );
    this.camera.beta = Math.max(Math.PI / 9, Math.min((Math.PI * 5) / 12, this.camera.beta));
  }

  /**
   * While driving forwards, swing the orbit behind the vehicle so the road ahead stays in view.
   * Orbiting by hand pauses the swing for a moment; reversing and stopping leave the view alone.
   */
  private followVehicle(seconds: number): string | null {
    const driven = this.frame.view?.vehicles?.find((vehicle) => vehicle.driven);
    if (this.followedAlpha !== undefined && Math.abs(this.camera.alpha - this.followedAlpha) > 1e-6)
      this.sinceOrbit = 0;
    this.sinceOrbit += seconds;
    this.followedAlpha = undefined;
    if (!driven) return null;
    if (driven.speed > 2 && this.sinceOrbit > 1.5) {
      const heading = vehicleHeading(driven.rotation);
      const behind = Math.atan2(-Math.cos(heading), -Math.sin(heading));
      const difference = Math.atan2(
        Math.sin(behind - this.camera.alpha),
        Math.cos(behind - this.camera.alpha),
      );
      this.camera.alpha += difference * (1 - Math.exp(-seconds * 2.5));
      this.followedAlpha = this.camera.alpha;
    }
    return driven.id;
  }

  public follow(seconds: number): void {
    const driven = this.followVehicle(seconds);
    const target = this.player.position.add(new Vector3(0, 85, 0));
    const generation = this.frame.view?.worldGeneration ?? 0;
    const arriving = generation !== this.framedGeneration;
    this.framedGeneration = generation;
    const easing = arriving ? 1 : 1 - Math.exp(-seconds * 8);
    // Move the orbit with its target, preserving the authored/player-selected angles and radius.
    this.camera.setTarget(
      Vector3.Lerp(this.camera.getTarget(), target, easing),
      false,
      false,
      true,
    );

    this.camera.getViewMatrix(true);
    if (this.scene.activeCamera !== this.camera) {
      this.restoreOcclusion();
      return;
    }
    const direction = target.subtract(this.camera.position),
      length = direction.length();
    const ray = new Ray(this.camera.position, direction.normalize(), length);
    const hit = this.scene.pickWithRay(
      ray,
      (mesh) => !!mesh.metadata?.worldEntity && mesh.metadata.worldEntity !== driven,
    );
    const building = this.batches?.pick(ray);
    if (building && (!hit?.hit || building.distance < hit.distance))
      // A low conveyor never hides the player.
      this.fade(building.buildingId === 'conveyor' ? null : building.id);
    else this.fade(hit?.hit ? hit.pickedMesh : null);
  }

  private fade(target: AbstractMesh | string | null): void {
    // A building that changed while faded has new meshes, so it is faded again.
    if (target === (this.faded?.target ?? null) && !this.faded?.mesh.isDisposed()) return;
    this.restoreOcclusion();
    if (!target) return;
    const lifted = typeof target === 'string' ? this.batches?.lift(target) : undefined;
    const meshes = typeof target === 'string' ? (lifted?.meshes ?? []) : [target];
    if (!meshes.length) return;
    const visible = meshes.map((mesh) => mesh.visibility);
    for (const mesh of meshes) mesh.visibility = Math.min(mesh.visibility, 0.25);
    this.faded = {
      target,
      mesh: meshes[0],
      restore: () => {
        for (const [index, mesh] of meshes.entries())
          if (!mesh.isDisposed()) mesh.visibility = visible[index];
        lifted?.release();
      },
    };
  }

  private restoreOcclusion(): void {
    this.faded?.restore();
    this.faded = undefined;
  }

  protected override onDestroy(): void {
    this.restoreOcclusion();
  }
}
