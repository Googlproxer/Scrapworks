import type { CollisionShape, QuarterTurn, WorldPosition } from './world';

export const RAPIER_VERSION = '0.21.0';

export interface WorldRotation {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

/** Authored metres; position is the body's centre, independent of building footprints. */
export interface PhysicsBodyDefinition {
  readonly id: string;
  readonly position: WorldPosition;
  readonly rotation: QuarterTurn;
  readonly collision: CollisionShape;
  readonly motion: 'dynamic' | 'kinematic';
  readonly mass: number;
  readonly travel?: {
    readonly axis: 'x' | 'z';
    readonly distance: number;
    readonly periodTicks: number;
  };
}

export interface PhysicsBodyView {
  readonly id: string;
  readonly position: WorldPosition;
  readonly rotation: WorldRotation;
  readonly collision: CollisionShape;
  readonly motion: PhysicsBodyDefinition['motion'];
}

/** How one body moves. Its shape and pose belong to its entity. */
export interface BodyMotion {
  readonly id: string;
  readonly linear: WorldPosition;
  readonly angular: WorldPosition;
}

/**
 * What the physics engine knows that entity records do not. Loading builds every collider again
 * from the world, so contacts settle afresh and a loose object can end up very slightly elsewhere.
 */
export interface PhysicsSnapshot {
  readonly format: 4;
  readonly engine: 'rapier3d';
  readonly engineVersion: string;
  /** Centre of the player's capsule. */
  readonly player: WorldPosition;
  readonly verticalVelocity: number;
  /** Bodies and vehicles in motion. All others are at rest. */
  readonly moving: readonly BodyMotion[];
}

/** Saves from before format 4: engine-owned bytes, and stable IDs in native iteration order. */
export interface NativePhysicsSnapshot {
  readonly format: 3;
  readonly engine: 'rapier3d';
  readonly engineVersion: string;
  readonly bytes: Uint8Array;
  readonly bodyIds: readonly string[];
  readonly verticalVelocity: number;
}
