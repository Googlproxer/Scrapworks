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
  eligibility: [stack('plate', 4), stack('mechanical-part', 2), stack('electrical-part', 2)],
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
