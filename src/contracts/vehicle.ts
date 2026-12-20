import type { InventoryData } from './simulation';
import type { WorldRotation } from './physics';
import type { WorldPosition } from './world';

/** Vehicle models the player can build. The light scrap buggy is the first. */
export const VEHICLE_MODELS = ['scrap-buggy'] as const;

export type VehicleModel = (typeof VEHICLE_MODELS)[number];

export const isVehicleModel = (id: unknown): id is VehicleModel =>
  VEHICLE_MODELS.includes(id as VehicleModel);

/** Simulation-owned vehicle state. Pose lives on the entity transform; Rapier owns dynamics. */
export interface VehicleData {
  model: VehicleModel;
  /** Small cargo hold, moved with the same transfer controls as item storage. */
  cargo: InventoryData;
  /** True while the player sits in this vehicle. */
  driven: boolean;
}

/** Throttle and steering in the vehicle's own frame, each from -1 to 1. */
export interface DriveInput {
  readonly throttle: number;
  readonly steer: number;
}

/** Detached presentation of one vehicle. */
export interface VehicleView {
  readonly id: string;
  readonly model: VehicleModel;
  readonly position: WorldPosition;
  readonly rotation: WorldRotation;
  /** Front wheel steering angle in radians, positive to the vehicle's right. */
  readonly steer: number;
  /** Signed forward speed in metres per second. */
  readonly speed: number;
  readonly driven: boolean;
}

export type VehicleCommand =
  | { type: 'vehicle-enter'; target: string }
  | { type: 'vehicle-exit' }
  | { type: 'vehicle-recover'; target: string }
  | { type: 'vehicle-pick-up'; target: string };

export function isVehicleCommand(command: { readonly type: string }): command is VehicleCommand {
  return command.type.startsWith('vehicle-');
}
