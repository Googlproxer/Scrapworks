import type { DriveInput, VehicleModel } from '@contracts/vehicle';
import type { WorldRotation } from '@contracts/physics';
import { VEHICLE_SETTINGS, type VehicleSettings } from '@content/vehicles';
import { RAPIER } from './rapier';

/** Wheels in Rapier's order: front left, front right, rear left, rear right. */
const FRONT = [0, 1] as const;

/** Rapier's forward axis index for +Z, the game's model-forward direction. */
const FORWARD_Z = 2;

export function chassisCollider(model: VehicleModel): RAPIER.ColliderDesc {
  const s = VEHICLE_SETTINGS[model];
  return RAPIER.ColliderDesc.cuboid(s.width / 2, s.height / 2, s.length / 2)
    .setMass(s.mass)
    .setFriction(0.4);
}

export function chassisBody(
  model: VehicleModel,
  position: { x: number; y: number; z: number },
  rotation: WorldRotation,
): RAPIER.RigidBodyDesc {
  const s = VEHICLE_SETTINGS[model];
  return RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(position.x, position.y, position.z)
    .setRotation(rotation)
    .setCcdEnabled(true)
    .setLinearDamping(s.linearDamping)
    .setAngularDamping(s.angularDamping);
}

/**
 * One ray-cast vehicle: Rapier's controller plus the arcade input shaping on top of it. The
 * controller itself is not part of a Rapier snapshot, so a restored world rebuilds it from the
 * restored chassis body.
 */
export class VehicleRig {
  public readonly settings: VehicleSettings;
  public readonly controller: RAPIER.DynamicRayCastVehicleController;
  public steer = 0;
  public speed = 0;

  public constructor(
    world: RAPIER.World,
    public readonly body: RAPIER.RigidBody,
    public readonly model: VehicleModel,
  ) {
    const s = (this.settings = VEHICLE_SETTINGS[model]);
    this.controller = world.createVehicleController(body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = FORWARD_Z;
    const down = { x: 0, y: -1, z: 0 };
    const axle = { x: -1, y: 0, z: 0 };
    for (const [x, z] of [
      [s.wheelX, s.wheelFrontZ],
      [-s.wheelX, s.wheelFrontZ],
      [s.wheelX, s.wheelRearZ],
      [-s.wheelX, s.wheelRearZ],
    ] as const) {
      const wheel = this.controller.numWheels();
      this.controller.addWheel(
        { x, y: s.wheelY, z },
        down,
        axle,
        s.suspensionRestLength,
        s.wheelRadius,
      );
      this.controller.setWheelMaxSuspensionTravel(wheel, s.suspensionTravel);
      this.controller.setWheelSuspensionStiffness(wheel, s.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(wheel, s.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(wheel, s.suspensionRelaxation);
      this.controller.setWheelFrictionSlip(wheel, s.frictionSlip);
      this.controller.setWheelSideFrictionStiffness(wheel, s.sideFrictionStiffness);
      this.controller.setWheelMaxSuspensionForce(wheel, s.mass * 9.81 * 2);
    }
  }

  /** Every wheel touches something: the vehicle rests on its suspension. */
  public get grounded(): boolean {
    for (let wheel = 0; wheel < this.controller.numWheels(); wheel++)
      if (!this.controller.wheelIsInContact(wheel)) return false;
    return true;
  }

  /**
   * Shape one substep of controls. Pressing against the direction of travel brakes before it
   * reverses; an empty seat holds the parking brake.
   */
  public control(input: DriveInput | null, seconds: number): void {
    const s = this.settings;
    const speed = this.controller.currentVehicleSpeed();
    const throttle = input ? Math.max(-1, Math.min(1, input.throttle)) : 0;
    const steerInput = input ? Math.max(-1, Math.min(1, input.steer)) : 0;
    const pace = Math.min(1, Math.abs(speed) / s.maxSpeed);
    const lock = s.maxSteer + (s.highSpeedSteer - s.maxSteer) * pace;
    // A positive angle turns the front wheels from +Z towards +X, the vehicle's right.
    const target = steerInput * lock;
    const step = s.steerRate * seconds;
    this.steer += Math.max(-step, Math.min(step, target - this.steer));

    // Brake against the direction of travel, easing off near a stop so it never reverses.
    const brake = (strength: number) =>
      -Math.sign(speed) * strength * s.brakeForce * Math.min(1, Math.abs(speed));

    let engine: number;
    if (!input) engine = Math.max(-s.brakeForce, Math.min(s.brakeForce, -speed * s.parkingGain));
    else if (throttle > 0)
      engine = speed < -0.5 ? brake(throttle) : speed < s.maxSpeed ? throttle * s.engineForce : 0;
    else if (throttle < 0)
      engine =
        speed > 0.5 ? brake(-throttle) : speed > -s.maxReverseSpeed ? throttle * s.engineForce : 0;
    else engine = -speed * s.rollingDrag;
    for (let wheel = 0; wheel < this.controller.numWheels(); wheel++) {
      this.controller.setWheelEngineForce(wheel, engine);
      this.controller.setWheelBrake(wheel, 0);
      this.controller.setWheelSteering(
        wheel,
        (FRONT as readonly number[]).includes(wheel) ? this.steer : 0,
      );
    }
  }

  public update(seconds: number, ignores: (collider: RAPIER.Collider) => boolean): void {
    this.controller.updateVehicle(
      seconds,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      (collider) => !ignores(collider),
    );
    this.speed = this.controller.currentVehicleSpeed();
  }

  public free(world: RAPIER.World): void {
    world.removeVehicleController(this.controller);
  }
}
