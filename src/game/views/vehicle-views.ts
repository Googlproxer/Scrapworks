import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { VehicleModel, VehicleView } from '@contracts/vehicle';
import type { WorldView } from '@contracts/world';
import { VEHICLE_SETTINGS } from '@content/vehicles';
import { buggyGeometry, buggyMaterials, type BuggyParts } from './buggy-geometry';

interface VehiclePresentation {
  readonly parts: BuggyParts;
  readonly model: VehicleModel;
  previous: Vector3;
  target: Vector3;
  previousRotation: Quaternion;
  targetRotation: Quaternion;
  interpolation: number;
  steer: number;
  speed: number;
}

/** Scene resources, pose interpolation and wheel animation only. No physics handles. */
export class VehicleViews {
  private readonly vehicles = new Map<string, VehiclePresentation>();
  private materials?: ReturnType<typeof buggyMaterials>;

  public constructor(private readonly scene: Scene) {}

  public sync(view: Pick<WorldView, 'vehicles' | 'changes'>, full: boolean): void {
    if (full) {
      const ids = new Set(view.vehicles?.map((vehicle) => vehicle.id));
      for (const id of this.vehicles.keys()) if (!ids.has(id)) this.remove(id);
    } else for (const id of view.changes?.removedIds ?? []) this.remove(id);
    for (const vehicle of (full ? view.vehicles : view.changes?.vehicles) ?? [])
      this.update(vehicle);
  }

  private update(vehicle: VehicleView): void {
    const target = new Vector3(
      vehicle.position.x * 100,
      vehicle.position.y * 100,
      vehicle.position.z * 100,
    );
    const rotation = new Quaternion(
      vehicle.rotation.x,
      vehicle.rotation.y,
      vehicle.rotation.z,
      vehicle.rotation.w,
    );
    let record = this.vehicles.get(vehicle.id);
    if (!record) {
      this.materials ??= buggyMaterials(this.scene);
      const parts = buggyGeometry(this.scene, vehicle.id, this.materials);
      for (const mesh of parts.root.getChildMeshes(false))
        mesh.metadata = { worldEntity: vehicle.id, vehicle: true };
      parts.root.metadata = { worldEntity: vehicle.id, vehicle: true };
      parts.root.position.copyFrom(target);
      parts.root.rotationQuaternion = rotation.clone();
      record = {
        parts,
        model: vehicle.model,
        previous: target.clone(),
        target,
        previousRotation: rotation.clone(),
        targetRotation: rotation,
        interpolation: 1,
        steer: vehicle.steer,
        speed: vehicle.speed,
      };
      this.vehicles.set(vehicle.id, record);
      return;
    }
    record.steer = vehicle.steer;
    record.speed = vehicle.speed;
    if (record.target.equals(target) && record.targetRotation.equals(rotation)) return;
    record.previous.copyFrom(record.parts.root.position);
    record.previousRotation.copyFrom(record.parts.root.rotationQuaternion!);
    record.target.copyFrom(target);
    record.targetRotation.copyFrom(rotation);
    record.interpolation = 0;
  }

  public present(seconds: number, stepSeconds: number): void {
    if (seconds <= 0) return;
    for (const record of this.vehicles.values()) {
      const { root, steering, wheels } = record.parts;
      if (record.interpolation < 1) {
        record.interpolation = Math.min(1, record.interpolation + seconds / stepSeconds);
        Vector3.LerpToRef(record.previous, record.target, record.interpolation, root.position);
        Quaternion.SlerpToRef(
          record.previousRotation,
          record.targetRotation,
          record.interpolation,
          root.rotationQuaternion!,
        );
      }
      for (const hub of steering) hub.rotation.y += (record.steer - hub.rotation.y) * 0.5;
      const radius = VEHICLE_SETTINGS[record.model].wheelRadius;
      const spin = (record.speed * seconds) / radius;
      for (const wheel of wheels) wheel.rotation.x = (wheel.rotation.x + spin) % (Math.PI * 2);
    }
  }

  private remove(id: string): void {
    const record = this.vehicles.get(id);
    if (!record) return;
    record.parts.root.dispose(false, false);
    this.vehicles.delete(id);
  }

  public dispose(): void {
    for (const id of [...this.vehicles.keys()]) this.remove(id);
    this.materials?.dispose();
    this.materials = undefined;
  }
}
