import type { ItemStack } from '../contracts/simulation';
import type { VehicleModel } from '../contracts/vehicle';
import type { OpeningTechnology } from './opening';
import type { EquipmentBlueprint } from './first-factory';

const stack = (item: string, quantity: number): ItemStack => ({ item, quantity });

/**
 * Provisional playtest handling for the light scrap buggy, in metres, kilograms, newtons and
 * seconds. Arcade feel matters more than physical accuracy; see
 * docs/design/player-traversal-and-raised-roads.md.
 */
export const VEHICLE_SETTINGS = Object.freeze({
  'scrap-buggy': Object.freeze({
    /** Chassis box, centred on the vehicle origin. */
    width: 1.5,
    height: 0.5,
    length: 2.6,
    mass: 420,
    /** Wheel mounts below the chassis centre, measured from the centre of the box. */
    wheelX: 0.78,
    wheelFrontZ: 0.95,
    wheelRearZ: -0.9,
    wheelY: -0.15,
    wheelRadius: 0.38,
    suspensionRestLength: 0.32,
    suspensionTravel: 0.25,
    suspensionStiffness: 30,
    suspensionCompression: 4.4,
    suspensionRelaxation: 2.3,
    frictionSlip: 2.2,
    sideFrictionStiffness: 1,
    /** Top speed forwards and in reverse. */
    maxSpeed: 12,
    maxReverseSpeed: 5,
    /** Drive force per rear wheel at full throttle. */
    engineForce: 600,
    /**
     * Braking force per wheel against the direction of travel. Rapier's wheel brake does not grip
     * terrain meshes, so brakes act through the drive force instead.
     */
    brakeForce: 1000,
    /** Force per wheel, per metre per second of travel, that holds a parked or coasting buggy. */
    parkingGain: 6000,
    rollingDrag: 60,
    /** Steering lock at walking pace, narrowing at top speed so fast turns stay stable. */
    maxSteer: 0.55,
    highSpeedSteer: 0.18,
    steerRate: 3,
    /** Keeps a hard turn or a bump from flipping the buggy too easily. */
    angularDamping: 1.2,
    linearDamping: 0.05,
    cargoSlots: 8,
  }),
} as const satisfies Record<VehicleModel, unknown>);

export type VehicleSettings = (typeof VEHICLE_SETTINGS)[VehicleModel];

/** Enter, pick up and cargo access reach, from the player to the nearest point of the chassis. */
export const VEHICLE_REACH = 2.5;

export const SCRAP_BUGGY_TECHNOLOGY: OpeningTechnology = {
  id: 'personal-transport',
  name: 'Personal transport',
  requires: ['basic-fabrication', 'electrical-assembly'],
  costs: [stack('plate', 4), stack('mechanical-part', 2), stack('electrical-part', 2)],
  seconds: 20,
};

export const SCRAP_BUGGY_BLUEPRINT: EquipmentBlueprint = {
  id: 'scrap-buggy',
  name: 'Scrap buggy',
  technology: 'personal-transport',
  inputs: [
    stack('plate', 8),
    stack('wire', 4),
    stack('mechanical-part', 4),
    stack('electrical-part', 2),
  ],
};

/** Heading in radians from +Z towards +X, the game's facing convention, from a body rotation. */
export function vehicleHeading(rotation: {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}): number {
  const q = rotation;
  const x = 2 * (q.x * q.z + q.w * q.y),
    z = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.hypot(x, z) > 1e-6 ? Math.atan2(x, z) : 0;
}

/** Whether a vehicle's chassis outline overlaps an axis-aligned box on the ground plan. */
export function vehicleOverlapsBox(
  model: VehicleModel,
  position: { readonly x: number; readonly z: number },
  heading: number,
  box: {
    readonly center: { readonly x: number; readonly z: number };
    readonly width: number;
    readonly depth: number;
  },
): boolean {
  const { width, length } = VEHICLE_SETTINGS[model];
  const sin = Math.sin(heading),
    cos = Math.cos(heading);
  const dx = box.center.x - position.x,
    dz = box.center.z - position.z;
  // Two rectangles are apart when a gap shows along an edge direction of either one.
  const spanX = Math.abs(sin) * length + Math.abs(cos) * width,
    spanZ = Math.abs(cos) * length + Math.abs(sin) * width,
    along = Math.abs(sin) * box.width + Math.abs(cos) * box.depth,
    across = Math.abs(cos) * box.width + Math.abs(sin) * box.depth;
  return (
    Math.abs(dx) < (box.width + spanX) / 2 &&
    Math.abs(dz) < (box.depth + spanZ) / 2 &&
    Math.abs(dx * sin + dz * cos) < (length + along) / 2 &&
    Math.abs(dx * cos - dz * sin) < (width + across) / 2
  );
}

/** Ground distance from a point to the nearest edge of a vehicle's chassis outline. */
export function vehicleDistance(
  model: VehicleModel,
  position: { readonly x: number; readonly z: number },
  heading: number,
  point: { readonly x: number; readonly z: number },
): number {
  const settings = VEHICLE_SETTINGS[model];
  const dx = point.x - position.x,
    dz = point.z - position.z;
  // Local axes: forward is (sin, cos) of the heading, right is (cos, -sin).
  const along = dx * Math.sin(heading) + dz * Math.cos(heading);
  const across = dx * Math.cos(heading) - dz * Math.sin(heading);
  return Math.hypot(
    Math.max(0, Math.abs(across) - settings.width / 2),
    Math.max(0, Math.abs(along) - settings.length / 2),
  );
}
