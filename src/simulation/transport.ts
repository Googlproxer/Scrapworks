import { LEGACY_OPENING, OPENING_SETTINGS } from '@content/opening';
import {
  matchesTransportFilter,
  uniqueTransportFilters,
  TRANSPORT_SETTINGS as settings,
} from '@content/transport';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import type { TransitUnit, TransportCommand, TransportSummary } from '@contracts/transport';
import type { CommandResult } from '@contracts/world';
import { BeltNetwork } from './belt-network';
import { buildingDistance } from './construction';
import type { FactoryContext } from './factory';
import type { SimulationEntity } from './opening-context';
import { transact } from './domain/inventory';
import { automaticMaterialRoutes } from './transport-topology';

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Same worker/clock/stock authority as production. No renderer, storage, RxJS or wall clock. */
export class TransportSystem {
  /** Owns belt state between steps. Without one, the records do. */
  private network?: BeltNetwork;
  private stale = false;
  /** Every building in ID order, as of the last topology refresh. */
  private layout: readonly SimulationEntity[] = [];
  private readonly extractedFrom = new WeakMap<TransitUnit, string>();

  public constructor(
    private readonly context: FactoryContext,
    private readonly onExtractorDelivery?: (recycler: SimulationEntity, origin: string) => void,
    private readonly onMachineChanged?: (machine: SimulationEntity) => void,
  ) {
    context.resources.factory!.transport ??= { connections: [], cursors: {} };
    this.refreshTopology();
  }

  private get catalogue() {
    return this.context.catalogue ?? LEGACY_OPENING;
  }

  private get state() {
    return this.context.resources.factory!.transport!;
  }

  private entities() {
    return [...this.context.machines].filter((e) => e.building).sort((a, b) => compare(a.id, b.id));
  }

  /** Buildings or conveyor turns changed. The next step rebuilds the routes. */
  public invalidate(): void {
    this.stale = true;
  }

  /** Write everything back to the entity and connection records, which then own the state. */
  public release(): void {
    this.network?.writeAll();
    this.network = undefined;
  }

  /** A machine's stock, recipe or switch changed, so belts waiting on it should look again. */
  public stockChanged(id: string): void {
    this.network?.stockChanged(id);
  }

  /** Bring one belt's record up to date before it is read. */
  public sync(entity: SimulationEntity): void {
    if (entity.transport) this.network?.write(entity.id);
  }

  /** Bring the connection records up to date before they are saved. */
  public syncConnections(): void {
    this.network?.writeConnections();
  }

  public refreshTopology(): void {
    this.release();
    this.stale = false;
    this.layout = this.entities();
    // Each output has at most one connection, so an unchanged target means an unchanged route.
    const previous = new Map(
      this.state.connections.map((edge) => [`${edge.from}:${edge.output}`, edge]),
    );
    this.state.connections = automaticMaterialRoutes(this.layout).map((route) => {
      const edge = previous.get(`${route.from}:${route.output}`);
      return edge?.to === route.to && edge.input === route.input
        ? edge
        : {
            ...route,
            id: this.context.allocateId('material'),
            cooldown: settings.intervalTicks,
            lastItem: null,
          };
    });
    const retained = new Set(this.state.connections.map((edge) => edge.id));
    for (const [target, edge] of Object.entries(this.state.cursors))
      if (!retained.has(edge)) delete this.state.cursors[target];
  }

  private near(e: SimulationEntity) {
    return (
      !!e.building &&
      buildingDistance(
        this.context.definition,
        this.context.player.transform!.position,
        e.building,
      ) <=
        OPENING_SETTINGS.reach + 1e-9
    );
  }

  public detach(id: string): void {
    this.release();
    this.invalidate();
    const removed = this.state.connections.filter((c) => c.from === id || c.to === id);
    this.state.connections = this.state.connections.filter((c) => !removed.includes(c));
    for (const [target, edge] of Object.entries(this.state.cursors))
      if (target === id || removed.some((c) => c.id === edge)) delete this.state.cursors[target];
  }

  public command(command: TransportCommand): CommandResult {
    const { player, resources } = this.context;
    if (player.opening!.handcraft) return result('busy');
    const target = this.context.get(command.target);
    if (!target?.transport || !this.near(target)) return result('out-of-reach');
    const technology = this.catalogue.blueprints.find(
      (entry) => entry.id === target.building!.buildingId,
    )?.technology;
    if (!technology || !resources.research[technology]?.unlocked) return result('locked');
    this.sync(target);
    const transport = target.transport;
    if (command.type === 'transport-configure') {
      if (
        command.filters.some(
          (item) =>
            item !== null &&
            item !== ANY_TRANSPORT_FILTER &&
            !Object.hasOwn(this.catalogue.content.items, item),
        ) ||
        !uniqueTransportFilters(command.filters)
      )
        return result('invalid-request');
      if (
        target.building!.buildingId === 'conveyor' &&
        command.filters.some((item) => item !== null)
      )
        return result('invalid-request');
      if (
        (target.building!.buildingId === 'sorter' || target.building!.rise !== undefined) &&
        command.turn !== 'straight'
      )
        return result('invalid-request');
      // A filter edit can add an exit while other lanes are occupied, but held items keep their route.
      if (
        target.building!.buildingId === 'sorter' &&
        JSON.stringify(transport.filters) !== JSON.stringify(command.filters) &&
        transport.units.some(
          (unit) => !matchesTransportFilter(command.filters[unit.lane], unit.item),
        )
      )
        return result('busy');
      if (transport.turn !== command.turn) this.invalidate();
      transport.turn = command.turn;
      transport.filters = [...command.filters];
    } else {
      const contents = transport.units.map((u) => ({ item: u.item, quantity: 1 }));
      if (!contents.length) return result('missing-input');
      if (!transact(player.inventory!, [], contents, this.catalogue.content))
        return result('capacity');
      transport.units = [];
    }
    this.network?.read(target.id);
    this.context.mark(target, true);
    this.context.mark(player, true);
    return result();
  }

  public step(): void {
    if (this.stale) this.refreshTopology();
    this.network ??= new BeltNetwork({
      entities: this.layout,
      state: this.state,
      catalogue: this.catalogue,
      stepSeconds: this.context.resources.stepSeconds,
      origins: this.extractedFrom,
      onMachineChanged: (machine) => {
        this.context.mark(machine, true);
        this.onMachineChanged?.(machine);
      },
      onExtractorDelivery: this.onExtractorDelivery,
    });
    this.network.step();
  }

  public summary(): TransportSummary {
    if (this.stale) this.release();
    this.syncConnections();
    return {
      connections: this.state.connections.map((c) => ({ ...c })),
      segments:
        this.network?.segments() ??
        this.entities().flatMap((e) =>
          e.transport ? [{ id: e.id, ...structuredClone(e.transport) }] : [],
        ),
    };
  }
}
