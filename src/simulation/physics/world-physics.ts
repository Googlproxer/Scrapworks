import type { WorldDefinition, WorldPosition } from '@contracts/world';
import type { PhysicsBodyDefinition, PhysicsSnapshot, WorldRotation } from '@contracts/physics';
import { requireInvariant as check } from '@contracts/simulation';
import type { WorldCollider } from '@core/world-collision';
import { FIXED_STEP_SECONDS, PLAYER_RADIUS } from '../world-rules';
import { PHYSICS_ENGINE_VERSION, RAPIER } from './rapier';
import { assertFixedPose, assertRestoredBody } from './snapshot-validation';
import { wadingBarrier } from './wading-barrier';
import {
  chunkAt,
  chunkSurface,
  MAX_WADING_DEPTH,
  terrainHeight,
  terrainWaterAt,
  worldChunkKey,
  WORLD_CHUNK_METRES,
} from '@core/world-terrain';
import type { DriveInput, VehicleModel } from '@contracts/vehicle';
import { chassisBody, chassisCollider, VehicleRig } from './vehicle-rig';
import type { WheelContact } from '../ground-wear';

export const PHYSICS_SUBSTEPS = 3;

export const PLAYER_HEIGHT = 1.7;

export const COLLISION_SKIN = 0.002;

const STEP = FIXED_STEP_SECONDS / PHYSICS_SUBSTEPS;
// Rapier 0.21's character controller predicts platform contacts beyond its offset.
const PLATFORM_CONTACT_PREDICTION = 0.05;
const identity = { x: 0, y: 0, z: 0, w: 1 };

export type NamedCollider = WorldCollider & {
  readonly source: 'entity' | 'terrain';
  readonly id: string;
};

/** A vehicle's authoritative pose, as the ECS stores it between structural boundaries. */
export interface VehicleSource {
  readonly id: string;
  readonly model: VehicleModel;
  readonly position: WorldPosition;
  readonly rotation: WorldRotation;
}

export interface VehiclePose {
  readonly position: WorldPosition;
  readonly rotation: WorldRotation;
  readonly steer: number;
  readonly speed: number;
  readonly sleeping: boolean;
}

/** Where a seated player's feet sit, relative to the chassis centre. */
const SEAT_DROP = 0.25;

/** One simulation-owned physics backend. Native handles never leave this module. */
export class WorldPhysics {
  private readonly world: RAPIER.World;
  private readonly bodies = new Map<string, RAPIER.RigidBody>();
  private readonly bodyKeys = new Map<number, string>();
  private readonly kinematics = new Map<string, PhysicsBodyDefinition>();
  private previousActive = new Set<string>();
  private readonly fixedKeys = new Map<string, string>();
  private readonly terrainKeys = new Set<string>();
  private terrainActors = new Set<string>();
  private terrainAnchor = '';
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly player: RAPIER.RigidBody;
  private readonly playerCollider: RAPIER.Collider;
  private verticalVelocity = 0;
  private disposed = false;
  private restoring = false;
  private restoringActors = false;
  private readonly playerKey: string;
  private readonly vehicles = new Map<string, VehicleRig>();
  private driving: string | null = null;
  private contacts: WheelContact[] = [];

  public constructor(
    private readonly definition: WorldDefinition,
    playerId: string,
    position: WorldPosition,
    snapshot?: PhysicsSnapshot,
    /** The vehicle a restored player sits in; their collider is then disabled. */
    driving?: string,
  ) {
    this.playerKey = `player:${playerId}`;
    this.restoring = !!snapshot;
    this.restoringActors = !!snapshot;
    this.world = snapshot
      ? RAPIER.World.restoreSnapshot(Uint8Array.from(snapshot.bytes))
      : new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    check(this.world, 'Invalid Rapier snapshot bytes');
    try {
      if (snapshot) {
        check(
          snapshot.format === 3 && snapshot.engineVersion === PHYSICS_ENGINE_VERSION,
          'Unsupported Rapier snapshot version',
        );
        let index = 0;
        this.world.forEachRigidBody((body) => {
          const id = snapshot.bodyIds[index++];
          check(id && !this.bodies.has(id), 'Invalid physics body identity');
          this.bodies.set(id, body);
          this.bodyKeys.set(body.handle, id);
          if (id.startsWith('entity:')) this.terrainActors.add(id);
        });
        check(index === snapshot.bodyIds.length, 'Physics snapshot population mismatch');
        this.verticalVelocity = snapshot.verticalVelocity;
        check(
          this.world.gravity.x === 0 &&
            Math.abs(this.world.gravity.y + 9.81) < 0.00001 &&
            this.world.gravity.z === 0 &&
            Math.abs(this.world.timestep - STEP) < 0.000001,
          'Physics snapshot/world configuration mismatch',
        );
      } else this.world.timestep = STEP;
      const { origin, columns, rows, metresPerCell } = definition.grid;
      const width = columns * metresPerCell;
      const depth = rows * metresPerCell;
      const cx = origin.x + width / 2;
      const cz = origin.z + depth / 2;
      this.fixed(
        'floor',
        { x: 0, y: definition.landscape ? -2 : 0, z: 0 },
        new RAPIER.ColliderDesc(new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 })),
      );
      this.syncTerrain(position);
      for (const [id, x, z, w, d] of [
        ['west', origin.x - 0.5, cz, 1, depth + 2],
        ['east', origin.x + width + 0.5, cz, 1, depth + 2],
        ['south', cx, origin.z - 0.5, width + 2, 1],
        ['north', cx, origin.z + depth + 0.5, width + 2, 1],
      ] as const)
        this.fixed(
          `boundary:${id}`,
          { x, y: definition.landscape ? 49 : 5, z },
          RAPIER.ColliderDesc.cuboid(w / 2, definition.landscape ? 51 : 5, d / 2),
        );
      if (!snapshot) {
        const player = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(position.x, position.y + PLAYER_HEIGHT / 2 + 0.01, position.z)
            .lockRotations(),
        );
        this.bodies.set(`player:${playerId}`, player);
        this.bodyKeys.set(player.handle, `player:${playerId}`);
        this.world.createCollider(
          RAPIER.ColliderDesc.capsule(PLAYER_HEIGHT / 2 - PLAYER_RADIUS, PLAYER_RADIUS),
          player,
        );
      }
      const player = this.bodies.get(`player:${playerId}`);
      check(player && player.numColliders() === 1, 'Missing physics player');
      this.player = player;
      this.playerCollider = player.collider(0);
      this.driving = driving ?? null;
      if (snapshot) {
        assertRestoredBody(
          player,
          RAPIER.RigidBodyType.KinematicPositionBased,
          RAPIER.ColliderDesc.capsule(PLAYER_HEIGHT / 2 - PLAYER_RADIUS, PLAYER_RADIUS),
          false,
          !!driving,
        );
        const rotation = player.rotation();
        check(
          Math.hypot(rotation.x, rotation.y, rotation.z) < 0.00001 &&
            Math.abs(rotation.w - 1) < 0.00001,
          'Physics snapshot/player rotation mismatch',
        );
      }
      this.controller = this.world.createCharacterController(COLLISION_SKIN);
      this.controller.setSlideEnabled(true);
      this.controller.setCharacterMass(70);
      this.controller.setApplyImpulsesToDynamicBodies(true);
      this.controller.setMaxSlopeClimbAngle(
        definition.landscape ? (38 * Math.PI) / 180 : Math.PI / 4,
      );
      this.world.propagateModifiedBodyPositionsToColliders();
    } catch (error) {
      this.world.free();
      throw error;
    }
  }

  private syncTerrain(position: WorldPosition): void {
    if (!this.definition.landscape) return;
    const { origin, columns, rows, metresPerCell } = this.definition.grid;
    const coordinates = [chunkAt(position.x, position.z, origin)];
    for (const id of this.terrainActors) {
      const actor = this.bodies.get(id)!.translation();
      coordinates.push(chunkAt(actor.x, actor.z, origin));
    }
    for (const rig of this.vehicles.values()) {
      const actor = rig.body.translation();
      coordinates.push(chunkAt(actor.x, actor.z, origin));
    }
    const signature = [...new Set(coordinates.map(worldChunkKey))].sort().join(';');
    if (this.terrainAnchor === signature) return;
    this.terrainAnchor = signature;
    const wanted = new Set<string>();
    for (const coordinate of coordinates)
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const tile = { column: coordinate.column + dx, row: coordinate.row + dz };
          if (
            tile.column < 0 ||
            tile.row < 0 ||
            tile.column * WORLD_CHUNK_METRES >= columns * metresPerCell ||
            tile.row * WORLD_CHUNK_METRES >= rows * metresPerCell
          )
            continue;
          const key = `ground:${worldChunkKey(tile)}`;
          if (wanted.has(key)) continue;
          wanted.add(key);
          const waterKey = `deep-water:${worldChunkKey(tile)}`;
          if (this.terrainKeys.has(waterKey)) wanted.add(waterKey);
          if (this.terrainKeys.has(key)) continue;
          const surface = chunkSurface(this.definition, tile)!;
          this.fixed(
            key,
            { x: surface.x, y: 0, z: surface.z },
            RAPIER.ColliderDesc.trimesh(surface.positions, surface.indices),
          );
          this.terrainKeys.add(key);
          const barrier = wadingBarrier(this.definition, surface);
          if (barrier) {
            this.fixed(
              waterKey,
              { x: surface.x, y: 0, z: surface.z },
              RAPIER.ColliderDesc.trimesh(barrier.positions, barrier.indices),
            );
            this.terrainKeys.add(waterKey);
            wanted.add(waterKey);
          }
        }
    for (const key of this.terrainKeys) {
      if (wanted.has(key)) continue;
      const body = this.bodies.get(key)!;
      this.world.removeRigidBody(body);
      this.bodyKeys.delete(body.handle);
      this.bodies.delete(key);
      this.terrainKeys.delete(key);
    }
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  private shape(shape: PhysicsBodyDefinition['collision']): RAPIER.ColliderDesc {
    return shape.shape === 'box'
      ? RAPIER.ColliderDesc.cuboid(shape.width / 2, shape.height / 2, shape.depth / 2)
      : RAPIER.ColliderDesc.cylinder(shape.height / 2, shape.radius);
  }

  private fixed(id: string, position: WorldPosition, shape: RAPIER.ColliderDesc): void {
    if (this.restoring) {
      const body = this.bodies.get(id);
      assertRestoredBody(body, RAPIER.RigidBodyType.Fixed, shape);
      assertFixedPose(body, position);
      return;
    }
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z),
    );
    this.world.createCollider(shape, body);
    this.bodies.set(id, body);
    this.bodyKeys.set(body.handle, id);
  }

  /** Reconcile physical components only at an ECS structural boundary. */
  public syncBodies(sources: Iterable<PhysicsBodyDefinition>): void {
    const retained = new Set<string>();
    for (const source of sources) {
      const key = `entity:${source.id}`;
      retained.add(key);
      if (source.motion === 'kinematic') this.kinematics.set(source.id, source);
      if (this.bodies.has(key)) {
        if (this.restoringActors)
          assertRestoredBody(
            this.bodies.get(key),
            source.motion === 'dynamic'
              ? RAPIER.RigidBodyType.Dynamic
              : RAPIER.RigidBodyType.KinematicVelocityBased,
            this.shape(source.collision).setMass(source.mass).setFriction(0.6),
            source.motion === 'dynamic',
          );
        continue;
      }
      check(!this.restoringActors, 'Physics snapshot/body component mismatch');
      const descriptor =
        source.motion === 'dynamic'
          ? RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true)
          : RAPIER.RigidBodyDesc.kinematicVelocityBased();
      const angle = (source.rotation * Math.PI) / 2;
      const body = this.world.createRigidBody(
        descriptor
          .setTranslation(source.position.x, source.position.y, source.position.z)
          .setRotation({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) }),
      );
      this.world.createCollider(
        this.shape(source.collision).setMass(source.mass).setFriction(0.6),
        body,
      );
      this.bodies.set(key, body);
      this.bodyKeys.set(body.handle, key);
      this.previousActive.add(source.id);
    }
    for (const [key, body] of this.bodies)
      if (key.startsWith('entity:') && !retained.has(key)) {
        check(!this.restoringActors, 'Unexpected physics snapshot body');
        this.bodyKeys.delete(body.handle);
        this.world.removeRigidBody(body);
        this.bodies.delete(key);
        this.kinematics.delete(key.slice('entity:'.length));
        this.previousActive.delete(key.slice('entity:'.length));
      }
    if (this.restoringActors)
      for (const key of retained) this.previousActive.add(key.slice('entity:'.length));
    this.restoringActors = false;
    this.terrainActors = retained;
    this.syncTerrain(this.player.translation());
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  public syncStatic(colliders: readonly NamedCollider[]): void {
    check(!this.disposed, 'Disposed physics world');
    const retained = new Set<string>();
    for (const collider of colliders) {
      const key = `solid:${collider.source}:${collider.id}`;
      const signature = JSON.stringify(collider);
      check(!retained.has(key), 'Duplicate static collider identity');
      retained.add(key);
      if (this.restoring) this.fixed(key, collider.center, this.shape(collider));
      if (this.fixedKeys.has(key) && this.fixedKeys.get(key) !== signature) {
        this.bodyKeys.delete(this.bodies.get(key)!.handle);
        this.world.removeRigidBody(this.bodies.get(key)!);
        this.bodies.delete(key);
      }
      if (!this.bodies.has(key)) this.fixed(key, collider.center, this.shape(collider));
      this.fixedKeys.set(key, signature);
    }
    for (const [key, body] of this.bodies)
      if (key.startsWith('solid:') && !retained.has(key)) {
        check(!this.restoring, 'Unexpected physics snapshot solid');
        this.bodyKeys.delete(body.handle);
        this.world.removeRigidBody(body);
        this.bodies.delete(key);
        this.fixedKeys.delete(key);
      }
    this.world.propagateModifiedBodyPositionsToColliders();
    this.restoring = false;
  }

  public assertRestoredState(
    position: WorldPosition,
    poses: readonly { id: string; position: WorldPosition; rotation: WorldRotation }[],
  ): void {
    const expected = new Set([
      'floor',
      'boundary:west',
      'boundary:east',
      'boundary:south',
      'boundary:north',
      this.playerKey,
      ...this.terrainKeys,
      ...this.fixedKeys.keys(),
      ...poses.map((pose) => `entity:${pose.id}`),
      ...Array.from(this.vehicles.keys(), (id) => `vehicle:${id}`),
    ]);
    check(
      this.bodies.size === expected.size &&
        this.world.colliders.len() === expected.size &&
        Array.from(this.bodies.keys()).every((id) => expected.has(id)),
      'Physics snapshot identity mismatch',
    );
    const p = this.player.translation();
    check(
      Math.abs(p.x - position.x) < 0.00001 &&
        Math.abs(p.z - position.z) < 0.00001 &&
        Math.abs(p.y - PLAYER_HEIGHT / 2 - COLLISION_SKIN - position.y) < 0.02,
      'Physics snapshot/player pose mismatch',
    );
    for (const expectedPose of poses) {
      const actual = this.pose(expectedPose.id);
      check(
        Math.hypot(
          actual.position.x - expectedPose.position.x,
          actual.position.y - expectedPose.position.y,
          actual.position.z - expectedPose.position.z,
        ) < 0.00001 &&
          Math.hypot(
            actual.rotation.x - expectedPose.rotation.x,
            actual.rotation.y - expectedPose.rotation.y,
            actual.rotation.z - expectedPose.rotation.z,
            actual.rotation.w - expectedPose.rotation.w,
          ) < 0.00001,
        'Physics snapshot/entity pose mismatch',
      );
    }
  }

  public assertClearance(): void {
    const position = this.player.translation();
    this.world.colliders.forEach((collider) => {
      if (collider.handle === this.playerCollider.handle) return;
      const contact = collider.contactShape(this.playerCollider.shape, position, identity, 0);
      check(!contact || contact.distance >= -0.00001, 'Player spawn has no collision clearance');
    });
  }

  public movePlayer(x: number, z: number, tick: number): WorldPosition {
    check(!this.disposed, 'Disposed physics world');
    check(!this.driving, 'The seated player cannot walk');
    for (let substep = 0; substep < PHYSICS_SUBSTEPS; substep++) {
      this.moveKinematics(tick, substep);
      this.verticalVelocity -= 9.81 * STEP;
      this.computePlayerMovement({
        x: x / PHYSICS_SUBSTEPS,
        y: this.verticalVelocity * STEP,
        z: z / PHYSICS_SUBSTEPS,
      });
      const movement = this.controller.computedMovement();
      const previous = this.player.translation();
      this.player.setNextKinematicTranslation({
        x: previous.x + movement.x,
        y: previous.y + movement.y,
        z: previous.z + movement.z,
      });
      if (this.controller.computedGrounded()) this.verticalVelocity = 0;
      this.stepVehicles(null);
      this.world.step();
    }
    this.settleVehicles();
    const position = this.player.translation();
    this.syncTerrain(position);
    const feet = position.y - PLAYER_HEIGHT / 2 - COLLISION_SKIN;
    return { x: position.x, y: Math.abs(feet) < 0.02 ? 0 : feet, z: position.z };
  }

  /** Steer the vehicle the player sits in for one fixed step; returns the seated player's feet. */
  public drive(input: DriveInput, tick: number): WorldPosition {
    check(!this.disposed && this.driving, 'Disposed physics world or empty seat');
    const rig = this.vehicles.get(this.driving)!;
    for (let substep = 0; substep < PHYSICS_SUBSTEPS; substep++) {
      this.moveKinematics(tick, substep);
      this.stepVehicles(input);
      this.world.step();
      this.seatPlayer(rig);
    }
    this.settleVehicles();
    const position = this.player.translation();
    this.syncTerrain(position);
    return this.seatedFeet(rig);
  }

  private seatedFeet(rig: VehicleRig): WorldPosition {
    const p = rig.body.translation();
    return { x: p.x, y: Math.max(0, p.y - SEAT_DROP), z: p.z };
  }

  /** Carry the disabled player capsule with the seat, so chunk residency follows the driver. */
  private seatPlayer(rig: VehicleRig): void {
    const feet = this.seatedFeet(rig);
    this.player.setTranslation(
      { x: feet.x, y: feet.y + PLAYER_HEIGHT / 2 + COLLISION_SKIN, z: feet.z },
      false,
    );
    this.verticalVelocity = 0;
  }

  private moveKinematics(tick: number, substep: number): void {
    for (const source of this.kinematics.values()) {
      if (!source.travel) continue;
      const body = this.bodies.get(`entity:${source.id}`)!;
      const phase =
        ((tick + (substep + 1) / PHYSICS_SUBSTEPS) % source.travel.periodTicks) /
        source.travel.periodTicks;
      const offset = (1 - Math.abs(phase * 2 - 1)) * source.travel.distance;
      const target = {
        ...source.position,
        [source.travel.axis]: source.position[source.travel.axis] + offset,
      };
      const position = body.translation();
      body.setLinvel(
        {
          x: (target.x - position.x) / STEP,
          y: (target.y - position.y) / STEP,
          z: (target.z - position.z) / STEP,
        },
        false,
      );
    }
  }

  /** Suspension, drive and parking brakes; a parked vehicle that fell asleep costs nothing. */
  private stepVehicles(input: DriveInput | null): void {
    for (const [id, rig] of this.vehicles) {
      const driven = id === this.driving;
      if (!driven && rig.body.isSleeping()) continue;
      rig.control(driven ? input : null, STEP);
      rig.update(STEP, this.playerCollider);
      this.recordContacts(rig);
    }
  }

  /** Wheels rolling on terrain report where they touched and how far their contact travelled. */
  private recordContacts(rig: VehicleRig): void {
    const controller = rig.controller;
    const linear = rig.body.linvel(),
      angular = rig.body.angvel(),
      centre = rig.body.translation();
    for (let wheel = 0; wheel < controller.numWheels(); wheel++) {
      if (!controller.wheelIsInContact(wheel)) continue;
      const ground = controller.wheelGroundObject(wheel);
      if (!this.bodyKeys.get(ground?.parent()?.handle ?? -1)?.startsWith('ground:')) continue;
      const point = controller.wheelContactPoint(wheel);
      if (!point) continue;
      // Velocity of the chassis at the contact: v + ω × r.
      const rx = point.x - centre.x,
        ry = point.y - centre.y,
        rz = point.z - centre.z;
      const vx = linear.x + angular.y * rz - angular.z * ry,
        vz = linear.z + angular.x * ry - angular.y * rx;
      this.contacts.push({ x: point.x, z: point.z, dx: vx * STEP, dz: vz * STEP });
    }
  }

  /** Wheel contacts since the last call, oldest first. */
  public takeWheelContacts(): WheelContact[] {
    const contacts = this.contacts;
    this.contacts = [];
    return contacts;
  }

  /** Let an empty vehicle that has come to rest on its wheels sleep instead of jittering. */
  private settleVehicles(): void {
    for (const [id, rig] of this.vehicles) {
      if (id === this.driving || rig.body.isSleeping() || !rig.grounded) continue;
      const v = rig.body.linvel(),
        w = rig.body.angvel();
      // Rapier's wheel brakes do not grip terrain meshes, so a slow parked buggy is put to sleep
      // to hold it on a slope. Any contact wakes it again.
      if (Math.hypot(v.x, v.y, v.z) < 0.3 && Math.hypot(w.x, w.y, w.z) < 0.3) rig.body.sleep();
    }
  }

  /** Reconcile vehicle chassis bodies with the ECS at a structural boundary. */
  public syncVehicles(sources: Iterable<VehicleSource>): void {
    check(!this.disposed, 'Disposed physics world');
    const retained = new Set<string>();
    for (const source of sources) {
      const key = `vehicle:${source.id}`;
      retained.add(source.id);
      if (this.vehicles.has(source.id)) continue;
      let body = this.bodies.get(key);
      if (body)
        assertRestoredBody(body, RAPIER.RigidBodyType.Dynamic, chassisCollider(source.model), true);
      else {
        body = this.world.createRigidBody(
          chassisBody(source.model, source.position, source.rotation),
        );
        this.world.createCollider(chassisCollider(source.model), body);
        this.bodies.set(key, body);
        this.bodyKeys.set(body.handle, key);
      }
      this.vehicles.set(source.id, new VehicleRig(this.world, body, source.model));
    }
    for (const [id, rig] of this.vehicles) {
      if (retained.has(id)) continue;
      check(id !== this.driving, 'Cannot remove an occupied vehicle');
      rig.free(this.world);
      this.bodyKeys.delete(rig.body.handle);
      this.world.removeRigidBody(rig.body);
      this.bodies.delete(`vehicle:${id}`);
      this.vehicles.delete(id);
    }
    for (const key of this.bodies.keys())
      if (key.startsWith('vehicle:'))
        check(this.vehicles.has(key.slice('vehicle:'.length)), 'Unexpected physics vehicle');
    this.syncTerrain(this.player.translation());
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  /** A new chassis at this pose would not intersect anything but the ground. */
  public vehicleClearance(
    model: VehicleModel,
    position: WorldPosition,
    rotation: WorldRotation,
  ): boolean {
    check(!this.disposed, 'Disposed physics world');
    return !this.world.intersectionWithShape(
      position,
      rotation,
      chassisCollider(model).shape,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      undefined,
      (collider) => {
        const key = this.bodyKeys.get(collider.parent()?.handle ?? -1);
        return !key?.startsWith('ground:') && key !== 'floor';
      },
    );
  }

  public vehiclePose(id: string): VehiclePose {
    const rig = this.vehicles.get(id);
    check(rig, 'Missing physics vehicle');
    return {
      position: rig.body.translation(),
      rotation: rig.body.rotation(),
      steer: rig.steer,
      speed: rig.body.isSleeping() ? 0 : rig.speed,
      sleeping: rig.body.isSleeping(),
    };
  }

  public get occupied(): string | null {
    return this.driving;
  }

  /** Seat the player: their capsule stops colliding and follows the chassis. */
  public enterVehicle(id: string): WorldPosition {
    const rig = this.vehicles.get(id);
    check(rig && !this.driving, 'Missing vehicle or occupied seat');
    this.driving = id;
    this.playerCollider.setEnabled(false);
    rig.body.wakeUp();
    this.seatPlayer(rig);
    this.world.propagateModifiedBodyPositionsToColliders();
    return this.seatedFeet(rig);
  }

  /** A clear standing spot beside the occupied vehicle, or null when every side is blocked. */
  public exitSpot(): WorldPosition | null {
    check(this.driving, 'Empty seat');
    const rig = this.vehicles.get(this.driving)!;
    const centre = rig.body.translation();
    const q = rig.body.rotation();
    // The chassis' own right and forward directions, flattened onto the ground.
    const right = { x: 1 - 2 * (q.y * q.y + q.z * q.z), z: 2 * (q.x * q.z - q.w * q.y) };
    const forward = { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) };

    const flat = (v: { x: number; z: number }) => {
      const length = Math.hypot(v.x, v.z) || 1;
      return { x: v.x / length, z: v.z / length };
    };

    const r = flat(right),
      f = flat(forward);
    const side = rig.settings.width / 2 + PLAYER_RADIUS + 0.35;
    const end = rig.settings.length / 2 + PLAYER_RADIUS + 0.35;
    const capsule = new RAPIER.Capsule(PLAYER_HEIGHT / 2 - PLAYER_RADIUS, PLAYER_RADIUS);
    const { origin, columns, rows, metresPerCell } = this.definition.grid;
    for (const [dx, dz] of [
      [-r.x * side, -r.z * side],
      [r.x * side, r.z * side],
      [-f.x * end, -f.z * end],
      [f.x * end, f.z * end],
    ]) {
      const x = centre.x + dx,
        z = centre.z + dz;
      if (
        x < origin.x + PLAYER_RADIUS ||
        z < origin.z + PLAYER_RADIUS ||
        x > origin.x + columns * metresPerCell - PLAYER_RADIUS ||
        z > origin.z + rows * metresPerCell - PLAYER_RADIUS ||
        (terrainWaterAt(this.definition, x, z)?.depth ?? 0) > MAX_WADING_DEPTH
      )
        continue;
      const ground = terrainHeight(this.definition, x, z);
      // Stand slightly above the ground; gravity settles the player on the next step.
      const feet = Math.max(ground, centre.y - rig.settings.height) + 0.12;
      const blocked = this.world.intersectionWithShape(
        { x, y: feet + PLAYER_HEIGHT / 2, z },
        identity,
        capsule,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        this.playerCollider,
        undefined,
        (collider) => {
          const key = this.bodyKeys.get(collider.parent()?.handle ?? -1);
          return !key?.startsWith('ground:') && key !== 'floor';
        },
      );
      if (!blocked) return { x, y: feet, z };
    }
    return null;
  }

  /** Stand the player at a spot from {@link exitSpot} and restore their collision. */
  public exitVehicle(feet: WorldPosition): WorldPosition {
    check(this.driving, 'Empty seat');
    this.driving = null;
    const position = { x: feet.x, y: feet.y + PLAYER_HEIGHT / 2 + COLLISION_SKIN, z: feet.z };
    this.player.setTranslation(position, false);
    this.player.setNextKinematicTranslation(position);
    this.playerCollider.setEnabled(true);
    this.verticalVelocity = 0;
    this.world.propagateModifiedBodyPositionsToColliders();
    this.syncTerrain(position);
    return feet;
  }

  /** Set a stuck or overturned vehicle back on its wheels, keeping its heading. */
  public recoverVehicle(id: string): void {
    const rig = this.vehicles.get(id);
    check(rig, 'Missing physics vehicle');
    const p = rig.body.translation();
    const q = rig.body.rotation();
    const forward = { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) };
    const heading = Math.hypot(forward.x, forward.z) > 1e-6 ? Math.atan2(forward.x, forward.z) : 0;
    const ground = terrainHeight(this.definition, p.x, p.z);
    rig.body.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
    rig.body.setTranslation({ x: p.x, y: Math.max(p.y, ground) + 1.2, z: p.z }, true);
    rig.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    rig.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    rig.steer = 0;
    if (id === this.driving) this.seatPlayer(rig);
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  /** Rapier resolves collisions; this adapter limits automatic carrying to walkable support. */
  private computePlayerMovement(desired: RAPIER.Vector): void {
    const contacts: {
      body: RAPIER.RigidBody;
      linear: RAPIER.Vector;
      angular: RAPIER.Vector;
      contact: RAPIER.ShapeContact;
      velocity: RAPIER.Vector;
    }[] = [];
    const prediction =
      COLLISION_SKIN + PLATFORM_CONTACT_PREDICTION + Math.hypot(desired.x, desired.y, desired.z);
    try {
      for (const source of this.kinematics.values()) {
        const body = this.bodies.get(`entity:${source.id}`)!;
        const contact = body.collider(0).contactCollider(this.playerCollider, prediction);
        if (!contact) continue;
        contacts.push({
          body,
          contact,
          linear: body.linvel(),
          angular: body.angvel(),
          velocity: body.velocityAtPoint(contact.point1),
        });
      }

      const dot = (a: RAPIER.Vector, b: RAPIER.Vector) => a.x * b.x + a.y * b.y + a.z * b.z;

      const support = contacts
        .filter(
          ({ contact }) =>
            contact.normal1.y >= Math.cos(this.controller.maxSlopeClimbAngle()) &&
            contact.distance <= COLLISION_SKIN + Math.max(0, -dot(desired, contact.normal1)),
        )
        .sort((a, b) => a.contact.distance - b.contact.distance)[0];
      if (support) {
        // Supply support transport as input: native friction alone can miss substeps when
        // the character's downward cast starts inside the contact margin.
        const {
          velocity,
          contact: { normal1: n },
        } = support;
        const normalSpeed = dot(velocity, n);
        desired = {
          x: desired.x + (velocity.x - n.x * normalSpeed) * STEP,
          y: desired.y + (velocity.y - n.y * normalSpeed) * STEP,
          z: desired.z + (velocity.z - n.z * normalSpeed) * STEP,
        };
        const separation =
          COLLISION_SKIN + this.controller.normalNudgeFactor() - support.contact.distance;
        const correction = Math.max(0, separation - dot(desired, n));
        desired = {
          x: desired.x + n.x * correction,
          y: desired.y + n.y * correction,
          z: desired.z + n.z * correction,
        };
      }
      for (const entry of contacts) {
        const { body, contact, velocity } = entry;
        const normal = contact.normal1;
        let speed = dot(velocity, normal);
        if (entry !== support) {
          // A nearby corner is not a push until the surface can reach the capsule this step.
          speed = contact.distance <= COLLISION_SKIN + speed * STEP ? Math.max(0, speed) : 0;
          const push = Math.max(0, speed * STEP - Math.max(0, contact.distance - COLLISION_SKIN));
          const correction = push > 0 ? Math.max(0, push - dot(desired, normal)) : 0;
          desired = {
            x: desired.x + normal.x * correction,
            y: desired.y + normal.y * correction,
            z: desired.z + normal.z * correction,
          };
          // Preserve movement into or away from a stationary/receding surface. The native
          // shape cast enforces the surface; its predictive friction must not stop input early.
          const requestedSpeed = dot(desired, normal) / STEP;
          speed = speed > 0 ? Math.max(speed, requestedSpeed) : requestedSpeed;
        }
        // Native friction also carries side contacts. Expose only normal motion to the
        // character query; restore full velocities before the native dynamics step.
        body.setLinvel({ x: normal.x * speed, y: normal.y * speed, z: normal.z * speed }, false);
        body.setAngvel({ x: 0, y: 0, z: 0 }, false);
      }
      this.controller.computeColliderMovement(this.playerCollider, desired);
    } finally {
      for (const { body, linear, angular } of contacts) {
        body.setLinvel(linear, false);
        body.setAngvel(angular, false);
      }
    }
  }

  public pose(id: string): { position: WorldPosition; rotation: WorldRotation; sleeping: boolean } {
    const body = this.bodies.get(`entity:${id}`);
    check(body, 'Missing physics body');
    return { position: body.translation(), rotation: body.rotation(), sleeping: body.isSleeping() };
  }

  /** Include last frame's active set so the final pose of a body falling asleep is published. */
  public changedBodies(): Iterable<string> {
    const active = new Set<string>();
    this.world.forEachActiveRigidBody((body) => {
      const key = this.bodyKeys.get(body.handle);
      if (key?.startsWith('entity:')) active.add(key.slice('entity:'.length));
    });
    const changed = new Set([...active, ...this.previousActive]);
    this.previousActive = active;
    return changed;
  }

  public capture(): PhysicsSnapshot {
    check(!this.disposed, 'Disposed physics world');
    const ids = new Map(Array.from(this.bodies, ([id, body]) => [body.handle, id]));
    const bodyIds: string[] = [];
    this.world.forEachRigidBody((body) => {
      const id = ids.get(body.handle);
      check(id, 'Missing stable physics identity');
      bodyIds.push(id);
    });
    return {
      format: 3,
      engine: 'rapier3d',
      engineVersion: PHYSICS_ENGINE_VERSION,
      bytes: Array.from(this.world.takeSnapshot()),
      bodyIds,
      verticalVelocity: this.verticalVelocity,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bodies.clear();
    this.bodyKeys.clear();
    this.kinematics.clear();
    this.previousActive.clear();
    this.fixedKeys.clear();
    for (const rig of this.vehicles.values()) rig.free(this.world);
    this.vehicles.clear();
    this.world.free();
  }
}
