import { computed, signal } from '@angular/core';
import { OPENING_SETTINGS } from '@content/opening';
import { VEHICLE_REACH, vehicleDistance, vehicleHeading } from '@content/vehicles';
import type { WorldSelection } from '@contracts/game-client';
import type { Inspection } from '@contracts/simulation';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { buildingDistance } from '@simulation/construction';
import type { GameSession } from '../../../session/game-session';

interface InspectionPorts {
  world(): WorldView | null;
  definition(): WorldDefinition | undefined;
  session(): GameSession | undefined;
  /** Changes whenever the renderer is replaced, which ends every earlier subscription. */
  generation(): number;
  gameplayAllowed(): boolean;
  setUiFocused(focused: boolean): void;
  pickUp(pile: string): void;
}

/** What the player has selected in the world, and the live details of the open inspector. */
export class InspectionController {
  private readonly buildings = computed(() => this.ports.world()?.buildings);
  /** Kept while the same buildings stand, so looking many up does not scan the factory each time. */
  private readonly buildingsById = computed(
    () => new Map(this.buildings()?.map((building) => [building.id, building])),
  );
  private readonly selectionValue = signal<WorldSelection>(null);
  public readonly selection = this.selectionValue.asReadonly();
  public readonly selectedEntityId = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'entity' ? selection.id : null;
  });
  public readonly selectionLabel = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'entity'
      ? selection.id
      : selection
        ? 'Cell ' + (selection.cell.column + 1) + ', ' + (selection.cell.row + 1)
        : null;
  });
  private readonly detailsValue = signal<Inspection | null>(null);
  public readonly details = this.detailsValue.asReadonly();
  private readonly machineValue = signal<string | null>(null);
  public readonly machineId = this.machineValue.asReadonly();
  /** The open inspector can be read from afar, but its controls wait until the player is close. */
  public readonly outOfReach = computed(() => {
    const id = this.machineId();
    if (!id) return false;
    const distance = this.distance(id);
    return distance === null || distance > this.reach(id) + 1e-9;
  });
  private unsubscribe?: () => void;
  private revision = 0;

  public constructor(private readonly ports: InspectionPorts) {}

  /** The player pointed at something in the world. */
  public select(selection: WorldSelection): void {
    if (!this.ports.gameplayAllowed()) return;
    const entityId = selection?.kind === 'entity' ? selection.id : null;
    const previousId = this.selectedEntityId();
    const world = this.ports.world();
    this.selectionValue.set(selection);
    if (
      entityId &&
      (world?.buildings.some(
        (building) => building.id === entityId && building.buildingId !== 'test-building',
      ) ||
        this.vehicle(entityId))
    ) {
      // The player picked it in the world, so it is in view.
      this.open(entityId);
      return;
    }
    // World interaction stays available after removing gathering from the field kit.
    if (entityId && world?.ground?.some((pile) => pile.id === entityId))
      this.ports.pickUp(entityId);
    if (entityId === previousId) return;
    this.clearDetails();
    if (entityId) this.follow(entityId, () => this.selectedEntityId() === entityId);
  }

  public open(id: string): void {
    if (!this.ports.gameplayAllowed() || this.distance(id) === null) return;
    this.ports.setUiFocused(true);
    const revision = ++this.revision;
    const session = this.ports.session();
    this.machineValue.set(id);
    this.clearDetails();
    this.selectionValue.set({ kind: 'entity', id });
    this.follow(
      id,
      () =>
        this.ports.session() === session && revision === this.revision && this.machineId() === id,
    );
  }

  public close(): void {
    if (!this.machineId()) return;
    ++this.revision;
    this.machineValue.set(null);
    this.clearDetails();
  }

  /** Forget the selection and its details, as when the world behind them is replaced. */
  public clear(): void {
    this.clearDetails();
    this.selectionValue.set(null);
  }

  /**
   * Metres from the player to the nearest cell of a placed building, or to the chassis edge of a
   * vehicle (zero for the one being driven), or null if unknown.
   */
  public distance(id: string): number | null {
    const world = this.ports.world();
    if (!world) return null;
    const vehicle = this.vehicle(id);
    if (vehicle)
      return vehicle.driven
        ? 0
        : vehicleDistance(
            vehicle.model,
            vehicle.position,
            vehicleHeading(vehicle.rotation),
            world.player.position,
          );
    const building = this.buildingsById().get(id);
    const definition = this.ports.definition();
    if (!building || !definition) return null;
    return buildingDistance(definition, world.player.position, building);
  }

  private follow(id: string, current: () => boolean): void {
    const generation = this.ports.generation();
    this.unsubscribe = this.ports.session()?.subscribeDetails(id, (value) => {
      if (generation === this.ports.generation() && current()) this.detailsValue.set(value);
    });
  }

  private clearDetails(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.detailsValue.set(null);
  }

  private vehicle(id: string) {
    return this.ports.world()?.vehicles?.find((vehicle) => vehicle.id === id);
  }

  private reach(id: string): number {
    return this.vehicle(id) ? VEHICLE_REACH : OPENING_SETTINGS.reach;
  }
}
