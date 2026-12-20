import type { OpeningCatalogue } from '@content/opening';
import type { FactoryCommand } from '@contracts/factory';
import type { EntityData, SimulationInput } from '@contracts/simulation';
import { isVehicleModel, type VehicleCommand, type VehicleModel } from '@contracts/vehicle';
import type { CommandResult, WorldCommand, WorldDefinition } from '@contracts/world';
import { buildingCells } from '@content/machinery-spatial';
import { VEHICLE_REACH, VEHICLE_SETTINGS } from '@content/vehicles';
import { cellCenter, constructionGrid } from '@core/world-grid';
import { emptyInventory, planSlotWithdrawal, planTransaction, transact } from './domain/inventory';
import type { ConstructionIndex } from './construction';
import { validateIndexedPlacement } from './factory-placement';
import type { SimulationEntity } from './opening-context';
import type { WorldPhysics } from './physics/world-physics';

export interface VehicleContext {
  readonly definition: WorldDefinition;
  readonly catalogue: OpeningCatalogue;
  readonly player: SimulationEntity;
  readonly physics: WorldPhysics;
  construction(): ConstructionIndex;
  readonly research: Readonly<Record<string, { readonly unlocked: boolean }>>;
  vehicles(): Iterable<SimulationEntity>;
  liveDeposit(id: string): boolean;
  get(id: string): SimulationEntity | undefined;
  insert(data: EntityData): SimulationEntity;
  remove(id: string): void;
  mark(entity: SimulationEntity, detailsOnly?: boolean): void;
  allocateId(prefix: string): string;
}

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

/** Commands that act on the world around the player; a seated driver has to get out first. */
const handsOn = new Set<string>(['salvage', 'pickup', 'place']);

const PLAYER_FEET_REST = 0.8;

/** Ground distance from a point to the nearest edge of a vehicle's chassis outline. */
export function vehicleDistance(
  vehicle: Pick<SimulationEntity, 'transform' | 'vehicle'>,
  point: { readonly x: number; readonly z: number },
): number {
  const { position, facing } = vehicle.transform!;
  const settings = VEHICLE_SETTINGS[vehicle.vehicle!.model];
  const dx = point.x - position.x,
    dz = point.z - position.z;
  // Local axes: forward is (sin, cos) of the heading, right is (cos, -sin).
  const along = dx * Math.sin(facing) + dz * Math.cos(facing);
  const across = dx * Math.cos(facing) - dz * Math.sin(facing);
  return Math.hypot(
    Math.max(0, Math.abs(across) - settings.width / 2),
    Math.max(0, Math.abs(along) - settings.length / 2),
  );
}

/**
 * Vehicles: deploy, enter, exit, recover, pick up and cargo transfers, plus the driven step. All
 * state stays on ECS records; Rapier owns the chassis dynamics through {@link WorldPhysics}.
 */
export class VehicleSystem {
  private readonly motion = new Map<string, { steer: number; speed: number }>();

  public constructor(private readonly context: VehicleContext) {}

  /** The vehicle the player sits in. */
  public get driven(): SimulationEntity | undefined {
    for (const entity of this.context.vehicles()) if (entity.vehicle!.driven) return entity;
    return undefined;
  }

  public steer(id: string): number {
    return this.motion.get(id)?.steer ?? 0;
  }

  public speed(id: string): number {
    return this.motion.get(id)?.speed ?? 0;
  }

  /** Reconcile chassis bodies with the vehicle records at a structural boundary. */
  public sync(): void {
    this.context.physics.syncVehicles(
      Array.from(this.context.vehicles(), (entity) => ({
        id: entity.id,
        model: entity.vehicle!.model,
        position: entity.transform!.position,
        rotation: entity.transform!.rotation!,
      })),
    );
  }

  /**
   * Handle a vehicle command, or a factory command aimed at a vehicle or a vehicle item. Returns
   * null for anything else, which the caller passes on unchanged.
   */
  public command(command: WorldCommand): CommandResult | null {
    const driving = this.driven;
    switch (command.type) {
      case 'vehicle-enter':
        return this.enter(command.target);
      case 'vehicle-exit':
        return this.exit();
      case 'vehicle-recover':
        return this.recover(command.target);
      case 'vehicle-pick-up':
        return this.pickUp(command.target);
      case 'factory-place':
      case 'factory-place-active': {
        const toolbar = this.context.player.opening!.toolbar;
        const equipment =
          command.type === 'factory-place' ? command.equipment : toolbar?.slots[toolbar.active];
        if (isVehicleModel(equipment)) {
          if (driving) return result('busy');
          return this.deploy(equipment, command);
        }
        break;
      }
      case 'factory-transfer': {
        const target = this.context.get(command.target);
        if (target?.vehicle) return this.transfer(target, command);
        break;
      }
      case 'factory-collect-output': {
        if (this.context.get(command.target)?.vehicle) return result('invalid-request');
        break;
      }
      case 'factory-dismantle': {
        if (this.context.get(command.target)?.vehicle) return this.pickUp(command.target);
        break;
      }
    }
    if (
      driving &&
      (handsOn.has(command.type) ||
        command.type.startsWith('factory-') ||
        command.type.startsWith('transport-') ||
        command.type.startsWith('fluid-')) &&
      !(command.type === 'salvage' && command.target === null)
    )
      return result('busy');
    return null;
  }

  private reach(vehicle: SimulationEntity): boolean {
    if (vehicle.vehicle!.driven) return true;
    return (
      vehicleDistance(vehicle, this.context.player.transform!.position) <= VEHICLE_REACH + 1e-9
    );
  }

  private deploy(
    model: VehicleModel,
    command: Extract<FactoryCommand, { type: 'factory-place' | 'factory-place-active' }>,
  ): CommandResult {
    const { catalogue, player, definition } = this.context;
    const blueprint = catalogue.blueprints.find((entry) => entry.id === model);
    if (!blueprint || !this.context.research[blueprint.technology]?.unlocked)
      return result('locked');
    const placement = validateIndexedPlacement(
      this.context.construction(),
      player.transform!,
      model,
      command.cell,
      command.rotation,
      (id) => this.context.liveDeposit(id),
    );
    if (!placement.valid) return result(placement.reason);
    const building = placement.building!;
    const grid = constructionGrid(definition.grid);
    const cells = buildingCells(building).map((cell) => cellCenter(grid, cell));
    const x = cells.reduce((sum, cell) => sum + cell.x, 0) / cells.length;
    const z = cells.reduce((sum, cell) => sum + cell.z, 0) / cells.length;
    const heading = (building.rotation * Math.PI) / 2;
    const rotation = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) };
    // Drop the buggy onto its wheels from just above its resting height.
    const position = { x, y: building.position.y + PLAYER_FEET_REST + 0.2, z };
    if (!this.context.physics.vehicleClearance(model, position, rotation))
      return result('occupied');
    if (!transact(player.inventory!, [{ item: model, quantity: 1 }], [], catalogue.content))
      return result('missing-input');
    const id = this.context.allocateId('vehicle');
    this.context.insert({
      id,
      kind: 'vehicle',
      transform: { position, facing: heading, moving: false, sprinting: false, rotation },
      vehicle: {
        model,
        cargo: emptyInventory(VEHICLE_SETTINGS[model].cargoSlots),
        driven: false,
      },
    });
    this.sync();
    this.context.mark(player, true);
    return result();
  }

  private enter(id: string): CommandResult {
    const vehicle = this.context.get(id);
    if (!vehicle?.vehicle) return result('invalid-request');
    if (this.driven) return result('busy');
    if (!this.reach(vehicle)) return result('out-of-reach');
    const { player, physics } = this.context;
    player.opening!.salvage = null;
    vehicle.vehicle.driven = true;
    const feet = physics.enterVehicle(id);
    this.seat(feet, vehicle);
    this.context.mark(vehicle);
    return result();
  }

  private exit(): CommandResult {
    const vehicle = this.driven;
    if (!vehicle) return result('invalid-request');
    const { player, physics } = this.context;
    const spot = physics.exitSpot();
    if (!spot) return result('occupied');
    physics.exitVehicle(spot);
    vehicle.vehicle!.driven = false;
    const transform = player.transform!;
    transform.position = { ...spot };
    transform.moving = transform.sprinting = false;
    this.context.mark(player);
    this.context.mark(vehicle);
    return result();
  }

  private recover(id: string): CommandResult {
    const vehicle = this.context.get(id);
    if (!vehicle?.vehicle) return result('invalid-request');
    if (!this.reach(vehicle)) return result('out-of-reach');
    this.context.physics.recoverVehicle(id);
    this.publish();
    return result();
  }

  private pickUp(id: string): CommandResult {
    const vehicle = this.context.get(id);
    if (!vehicle?.vehicle) return result('invalid-request');
    if (vehicle.vehicle.driven) return result('busy');
    if (!this.reach(vehicle)) return result('out-of-reach');
    const { player, catalogue } = this.context;
    const cargo = vehicle.vehicle.cargo.slots.flatMap((slot) => (slot ? [{ ...slot }] : []));
    // Picking up returns the buggy itself and everything in its hold, never scrap.
    if (
      !transact(
        player.inventory!,
        [],
        [{ item: vehicle.vehicle.model, quantity: 1 }, ...cargo],
        catalogue.content,
      )
    )
      return result('capacity');
    this.context.remove(id);
    this.motion.delete(id);
    this.sync();
    this.context.mark(player, true);
    return result();
  }

  private transfer(
    vehicle: SimulationEntity,
    command: Extract<FactoryCommand, { type: 'factory-transfer' }>,
  ): CommandResult {
    const { player, catalogue } = this.context;
    if (command.buffer !== 'input' || !Object.hasOwn(catalogue.content.items, command.item))
      return result('invalid-request');
    if (!this.reach(vehicle)) return result('out-of-reach');
    const loading = command.direction === 'load';
    const cargo = vehicle.vehicle!.cargo;
    const source = loading ? player.inventory! : cargo;
    const destination = loading ? cargo : player.inventory!;
    const stack = { item: command.item, quantity: command.quantity };
    const sourceSlots =
      command.sourceSlot === undefined
        ? planTransaction(source, [stack], [], catalogue.content)
        : planSlotWithdrawal(source, command.sourceSlot, stack);
    if (!sourceSlots) return result('missing-input');
    const destinationSlots = planTransaction(destination, [], [stack], catalogue.content);
    if (!destinationSlots) return result('capacity');
    source.slots = sourceSlots;
    destination.slots = destinationSlots;
    this.context.mark(vehicle, true);
    this.context.mark(player, true);
    return result();
  }

  /**
   * Advance one fixed step for a seated player. Returns false when the player is on foot, so the
   * caller moves them with the walking motor instead.
   */
  public step(input: SimulationInput, tick: number): boolean {
    const vehicle = this.driven;
    if (vehicle) {
      const feet = this.context.physics.drive(input.drive ?? { throttle: 0, steer: 0 }, tick);
      this.seat(feet, vehicle);
    }
    return !!vehicle;
  }

  /** Copy changed chassis poses onto the vehicle records after a physics step. */
  public publish(): void {
    for (const entity of this.context.vehicles()) {
      const pose = this.context.physics.vehiclePose(entity.id);
      const transform = entity.transform!;
      const previous = this.motion.get(entity.id);
      const q = pose.rotation;
      const forward = { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) };
      const moving = !pose.sleeping;
      if (
        transform.position.x === pose.position.x &&
        transform.position.y === pose.position.y &&
        transform.position.z === pose.position.z &&
        transform.rotation!.x === q.x &&
        transform.rotation!.y === q.y &&
        transform.rotation!.z === q.z &&
        transform.rotation!.w === q.w &&
        transform.moving === moving &&
        previous?.steer === pose.steer &&
        previous.speed === pose.speed
      )
        continue;
      transform.position = { x: pose.position.x, y: pose.position.y, z: pose.position.z };
      transform.rotation = { x: q.x, y: q.y, z: q.z, w: q.w };
      if (Math.hypot(forward.x, forward.z) > 1e-6)
        transform.facing = Math.atan2(forward.x, forward.z);
      transform.moving = moving;
      this.motion.set(entity.id, { steer: pose.steer, speed: pose.speed });
      this.context.mark(entity);
    }
  }

  private seat(feet: { x: number; y: number; z: number }, vehicle: SimulationEntity): void {
    const transform = this.context.player.transform!;
    transform.position = { x: feet.x, y: feet.y, z: feet.z };
    transform.facing = vehicle.transform!.facing;
    transform.moving = transform.sprinting = false;
  }
}
