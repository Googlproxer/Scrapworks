import { LEGACY_OPENING, OPENING_SETTINGS } from '@content/opening';
import {
  matchesTransportFilter,
  transportTravelTicks,
  uniqueTransportFilters,
  TRANSPORT_SETTINGS as settings,
} from '@content/transport';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import type { FactoryChanges } from '@contracts/factory';
import type { SavedBelts } from '@contracts/save-frame';
import type {
  BeltView,
  MaterialConnection,
  MaterialRoute,
  TransitUnit,
  TransportCommand,
  TransportJam,
  TransportSummary,
} from '@contracts/transport';
import type { CommandResult } from '@contracts/world';
import { BeltNetwork } from './belt-network';
import { BeltWindow, type BeltSource } from './belt-window';
import { buildingDistance } from './construction';
import type { FactoryContext } from './factory';
import { AttentionTracker, ListTracker } from './list-tracker';
import type { SimulationEntity } from './opening-context';
import { transact } from './domain/inventory';
import { automaticMaterialRoutes } from './transport-topology';

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

const materialRoute = ({ id, from, output, to, input }: MaterialConnection): MaterialRoute => ({
  id,
  from,
  output,
  to,
  input,
});

const transportJam = ({ id, building }: SimulationEntity): TransportJam => ({
  id,
  buildingId: building!.buildingId,
});

/** A belt as the interface sees it, from a record that no network owns. */
function beltView(
  { id, transport, building }: SimulationEntity,
  tick: number,
  stepSeconds: number,
): BeltView {
  const { turn, filters, units, status } = transport!;
  const travel = transportTravelTicks(turn, stepSeconds, building!.rise);
  return {
    id,
    turn,
    filters: [...filters],
    units: units.map(({ progress, ...unit }) => ({
      ...unit,
      arrives: tick + Math.max(0, travel - progress),
    })),
    status,
  };
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Same worker/clock/stock authority as production. No renderer, storage, RxJS or wall clock. */
export class TransportSystem {
  /** Owns belt state between steps. Without one, the records do. */
  private network?: BeltNetwork;
  private stale = false;
  /** Every building in ID order, as of the last topology refresh. */
  private layout: readonly SimulationEntity[] = [];
  private readonly nearBelts = new BeltWindow();
  private readonly sentRoutes = new ListTracker<MaterialRoute>();
  private readonly sentJams = new AttentionTracker<'incompatible'>();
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
    this.running().step();
  }

  /** Copy the state of every belt, in building ID order. */
  public copy(): SavedBelts {
    return this.running().copy();
  }

  private running(): BeltNetwork {
    if (this.stale) this.refreshTopology();
    return (this.network ??= new BeltNetwork({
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
    }));
  }

  /** Every building in ID order, and the network that holds their belts, if there is one. */
  private source(): BeltSource {
    const { tick, stepSeconds } = this.context.resources;
    if (this.stale) this.release();
    const entities = this.stale ? this.entities() : this.layout;
    const { network } = this;
    return {
      entities,
      network,
      tick,
      read: (node) => network?.belt(node, tick) ?? beltView(entities[node], tick, stepSeconds),
    };
  }

  private jammed({ entities, network }: BeltSource, node: number): boolean {
    const { transport } = entities[node];
    return !!transport && (network?.status(node) ?? transport.status) === 'incompatible';
  }

  /** Changes since the last call: nearby belts, and every connection and jam. */
  public changes(full: boolean): Pick<FactoryChanges, 'routes' | 'belts' | 'jams'> {
    const source = this.source();
    const { connections } = this.state;
    return {
      routes: this.sentRoutes.changes(connections, () => connections.map(materialRoute), full),
      belts: this.nearBelts.changes(source, this.context.player.transform!.position, full),
      jams: this.sentJams.changes(
        source.entities,
        (node) => (this.jammed(source, node) ? 'incompatible' : undefined),
        transportJam,
        full,
      ),
    };
  }

  /** The whole of transport, near the player or not. */
  public summary(): TransportSummary {
    const source = this.source();
    const { entities } = source;
    return {
      connections: this.state.connections.map(materialRoute),
      segments: entities.flatMap(({ transport }, node) => (transport ? [source.read(node)] : [])),
      jams: entities.filter((_, node) => this.jammed(source, node)).map(transportJam),
    };
  }
}
