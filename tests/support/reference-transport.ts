/** Test-only oracle: the object-based belt rules that shipped before the flat-array network
 * (aed1a4b). It stays until the engine work in docs/plans/large-factory-engine.md is complete,
 * and is never a production backend. */
import { LEGACY_OPENING, OPENING_SETTINGS } from '@content/opening';
import { isMachineKind } from '@content/factory';
import { acceptsMachineMaterial } from '@content/machine-materials';
import {
  lanePort,
  MATERIAL_PORTS,
  materialPorts,
  matchesTransportFilter,
  SORTER_OUTPUTS,
  transportCapacity,
  transportTravelTicks,
  uniqueTransportFilters,
  TRANSPORT_SETTINGS as settings,
} from '@content/transport';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import type {
  MaterialConnection,
  ConveyorTurn,
  MaterialPort,
  PortFacing,
  TransitUnit,
  TransportCommand,
  TransportSummary,
} from '@contracts/transport';
import type { InventoryData, ItemStack } from '@contracts/simulation';
import type { BuildingView, CommandResult } from '@contracts/world';
import { buildingDistance } from '@simulation/construction';
import type { FactoryContext } from '@simulation/factory';
import type { SimulationEntity } from '@simulation/opening-context';
import { planTransaction, transact } from '@simulation/domain/inventory';
import { materialEndpointsAlign } from '@simulation/transport-topology';
import { buildingPort } from '@content/machinery-spatial';

type Route = Pick<MaterialConnection, 'from' | 'output' | 'to' | 'input'>;

const materialRouteKey = ({ from, output, to, input }: Route) =>
  JSON.stringify([from, output, to, input]);

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function outboundBag(entity: SimulationEntity): InventoryData | undefined {
  return entity.building!.buildingId === 'item-storage'
    ? entity.machine!.enabled
      ? entity.machine!.input
      : undefined
    : entity.machine?.output;
}

export class ReferenceTransport {
  private layout: { building: BuildingView; turn?: ConveyorTurn }[] = [];
  private readonly extractedFrom = new WeakMap<TransitUnit, string>();

  public constructor(
    private readonly context: FactoryContext,
    private readonly onExtractorDelivery?: (recycler: SimulationEntity, origin: string) => void,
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

  public refreshTopology(entities: readonly SimulationEntity[] = this.entities()): void {
    if (
      this.layout.length === entities.length &&
      entities.every(
        (entity, i) =>
          this.layout[i].building === entity.building &&
          this.layout[i].turn === entity.transport?.turn,
      )
    )
      return;

    this.layout = entities.map((entity) => ({
      building: entity.building!,
      turn: entity.transport?.turn,
    }));
    const previous = new Map(this.state.connections.map((edge) => [materialRouteKey(edge), edge]));
    this.state.connections = automaticMaterialRoutes(entities).map(
      (route) =>
        previous.get(materialRouteKey(route)) ?? {
          ...route,
          id: this.context.allocateId('material'),
          cooldown: settings.intervalTicks,
          lastItem: null,
        },
    );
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
      transport.turn = command.turn;
      transport.filters = [...command.filters];
    } else {
      const contents = transport.units.map((u) => ({ item: u.item, quantity: 1 }));
      if (!contents.length) return result('missing-input');
      if (!transact(player.inventory!, [], contents, this.catalogue.content))
        return result('capacity');
      transport.units = [];
    }
    this.context.mark(target, true);
    this.context.mark(player, true);
    return result();
  }

  private accepts(target: SimulationEntity, item: string): boolean {
    if (target.transport)
      return (
        target.building!.buildingId === 'conveyor' ||
        target.transport.filters.some((filter) => matchesTransportFilter(filter, item))
      );
    const kind = target.building?.buildingId;
    return (
      !!target.machine &&
      isMachineKind(kind) &&
      acceptsMachineMaterial(kind, target.machine.recipe, this.catalogue, item)
    );
  }

  public step(): void {
    const entities = this.entities(),
      byId = new Map(entities.map((e) => [e.id, e]));
    this.refreshTopology(entities);
    const taken = new Set<TransitUnit>();
    const incoming = new Map<string, TransitUnit[]>();
    const sourceBags = new Map<string, InventoryData>();
    const destBags = new Map<string, InventoryData>();
    const storageArrivals = new Map<string, ItemStack[]>();
    const served = new Set<string>();
    const stalledSorters = new Set<string>();

    const travel = (entity: SimulationEntity) =>
      transportTravelTicks(
        entity.transport!.turn,
        this.context.resources.stepSeconds,
        entity.building?.rise,
      );

    // Progress advances only on already-owned units. New arrivals cannot be offered this phase.
    for (const e of entities)
      for (const u of e.transport?.units ?? []) u.progress = Math.min(travel(e), u.progress + 1);
    const groups = new Map<string, MaterialConnection[]>();
    const outgoingByEntity = new Map<string, MaterialConnection[]>();
    for (const edge of [...this.state.connections].sort((a, b) => compare(a.id, b.id))) {
      edge.cooldown = Math.max(0, edge.cooldown - 1);
      const group = groups.get(edge.to) ?? [];
      group.push(edge);
      groups.set(edge.to, group);
      const outgoing = outgoingByEntity.get(edge.from) ?? [];
      outgoing.push(edge);
      outgoingByEntity.set(edge.from, outgoing);
    }

    const sorterLanes = (sorter: SimulationEntity, item: string): number[] => {
      const lanes: number[] = [];
      const exits = outgoingByEntity.get(sorter.id) ?? [];
      const { filters, lastAnyLane = -1 } = sorter.transport!;
      for (let offset = 1; offset <= SORTER_OUTPUTS.length; offset++) {
        const lane = (lastAnyLane + offset) % SORTER_OUTPUTS.length;
        const filter = filters[lane];
        if (!matchesTransportFilter(filter, item)) continue;
        const edge = exits.find((candidate) => candidate.output === lanePort(lane));
        if (!edge || !this.accepts(byId.get(edge.to)!, item)) continue;
        if (filter === ANY_TRANSPORT_FILTER) lanes.push(lane);
        else lanes.unshift(lane);
      }
      return lanes;
    };

    for (const [id, edges] of [...groups].sort(([a], [b]) => compare(a, b))) {
      const last = edges.findIndex((e) => e.id === this.state.cursors[id]);
      const ordered = [...edges.slice(last + 1), ...edges.slice(0, last + 1)];
      const target = byId.get(id)!;
      const targetKind = target.building!.buildingId;
      if (targetKind === 'item-storage' && !target.machine!.enabled) continue;

      const isMerge = (edge: MaterialConnection) =>
        targetKind === 'conveyor' &&
        (edge.input === 'left' || edge.input === 'right') &&
        byId.get(edge.from)?.building?.buildingId === 'conveyor';

      const through = edges.some(isMerge)
        ? ordered.find((edge) => edge.input === 'back')
        : undefined;
      if (through) ordered.unshift(...ordered.splice(ordered.indexOf(through), 1));
      for (const edge of ordered) {
        if (edge.cooldown) continue;
        const source = byId.get(edge.from)!;
        const stock = sourceBags.get(source.id) ?? outboundBag(source);
        const candidates = source.transport
          ? source.transport.units
              .filter(
                (u) =>
                  u.progress >= travel(source) &&
                  !taken.has(u) &&
                  (source.building!.buildingId === 'conveyor' || lanePort(u.lane) === edge.output),
              )
              .map((u) => ({ item: u.item, unit: u }))
          : [...new Set(stock?.slots.flatMap((s) => (s ? [s.item] : [])) ?? [])]
              .sort(compare)
              .map((item) => ({ item, unit: undefined }));
        const lastItem = candidates.findIndex((c) => c.item === edge.lastItem);
        // Keep each sorter lane in order, including when its input is a belt with mixed stock.
        const offers =
          source.building!.buildingId === 'sorter' ||
          (source.building!.buildingId === 'conveyor' && targetKind === 'sorter')
            ? candidates.slice(0, 1)
            : [...candidates.slice(lastItem + 1), ...candidates.slice(0, lastItem + 1)];
        for (const offer of offers) {
          const lanes = targetKind === 'sorter' ? sorterLanes(target, offer.item) : [0];
          if (!lanes.length || (targetKind !== 'sorter' && !this.accepts(target, offer.item))) {
            if (targetKind === 'sorter') stalledSorters.add(target.id);
            continue;
          }
          const bundle: ItemStack[] = [{ item: offer.item, quantity: 1 }];
          let deduction: (ItemStack | null)[] | null = null;
          if (stock) {
            deduction = planTransaction(stock, bundle, [], this.catalogue.content);
            if (!deduction) continue;
          }
          const arrivals = incoming.get(id) ?? [];
          let lane = 0;
          let addition: (ItemStack | null)[] | null = null;
          if (target.transport) {
            // Reserve the last slot for through traffic even while its edge is cooling down.
            let reserved = 0;
            if (through && isMerge(edge)) {
              const feeder = byId.get(through.from)!;
              const hasThroughStock = feeder.transport
                ? feeder.transport.units.some(
                    (u) =>
                      !taken.has(u) &&
                      (feeder.building!.buildingId === 'conveyor' ||
                        lanePort(u.lane) === through.output),
                  )
                : (sourceBags.get(feeder.id) ?? outboundBag(feeder))?.slots.some(Boolean);
              if (hasThroughStock) reserved = 1;
            }
            const held = [...target.transport.units, ...arrivals];
            const capacity = transportCapacity(targetKind) - reserved;
            lane =
              lanes.find(
                (candidate) => held.filter((u) => u.lane === candidate).length < capacity,
              ) ?? -1;
            if (lane < 0) continue;
          } else {
            const bag = destBags.get(id) ?? target.machine!.input;
            addition = planTransaction(bag, [], bundle, this.catalogue.content);
            if (!addition) continue;
          }
          if (deduction) sourceBags.set(source.id, { slots: deduction });
          if (offer.unit) taken.add(offer.unit);
          const scrapOrigin =
            offer.item === 'scrap'
              ? offer.unit
                ? this.extractedFrom.get(offer.unit)
                : source.building!.buildingId === 'extractor'
                  ? source.id
                  : undefined
              : undefined;
          if (target.transport) {
            const unit: TransitUnit = { item: offer.item, lane, progress: 0 };
            if (scrapOrigin) this.extractedFrom.set(unit, scrapOrigin);
            if (targetKind === 'conveyor' && edge.input !== 'back')
              unit.entry = edge.input as PortFacing;
            arrivals.push(unit);
            incoming.set(id, arrivals);
            if (targetKind === 'sorter' && target.transport.filters[lane] === ANY_TRANSPORT_FILTER)
              target.transport.lastAnyLane = lane;
          } else {
            destBags.set(id, { slots: addition! });
            if (targetKind === 'item-storage') {
              const received = storageArrivals.get(id) ?? [];
              received.push(...bundle);
              storageArrivals.set(id, received);
            }
            if (scrapOrigin && targetKind === 'recycler')
              this.onExtractorDelivery?.(target, scrapOrigin);
          }
          edge.cooldown = settings.intervalTicks;
          edge.lastItem = offer.item;
          this.state.cursors[id] = edge.id;
          served.add(`${source.id}:${edge.output}`);
          break;
        }
      }
    }
    // All proposals read phase-start containers; commit deductions and additions together.
    for (const e of entities) {
      const spent = sourceBags.get(e.id),
        received = destBags.get(e.id);
      if (e.building!.buildingId === 'item-storage') {
        // Reserve against phase-start stock and space, then commit both sides to one inventory.
        if (spent && received)
          e.machine!.input.slots = planTransaction(
            spent,
            [],
            storageArrivals.get(e.id)!,
            this.catalogue.content,
          )!;
        else if (spent || received) e.machine!.input = (spent ?? received)!;
      } else {
        if (spent) e.machine!.output = spent;
        if (received) e.machine!.input = received;
      }
      if (e.transport) {
        e.transport.units = [
          ...e.transport.units.filter((u) => !taken.has(u)),
          ...(incoming.get(e.id) ?? []),
        ];
        const outgoing = outgoingByEntity.get(e.id) ?? [];
        const transport = e.transport;
        const waiting = transport.units.filter((u) => u.progress >= travel(e));
        const incompatible = waiting.some((u) => {
          const port =
            e.building!.buildingId === 'sorter'
              ? lanePort(u.lane)
              : materialPorts('conveyor', transport.turn).output[0];
          const edge = outgoing.find((c) => c.output === port),
            target = edge && byId.get(edge.to);
          return (
            target &&
            (target.building!.buildingId === 'sorter'
              ? sorterLanes(target, u.item).length === 0
              : !this.accepts(target, u.item))
          );
        });
        transport.status = stalledSorters.has(e.id)
          ? 'incompatible'
          : !transport.units.length
            ? 'idle'
            : !outgoing.length
              ? 'disconnected'
              : incompatible
                ? 'incompatible'
                : transport.units.some(
                      (u) =>
                        u.progress >= travel(e) &&
                        !served.has(
                          `${e.id}:${e.building!.buildingId === 'sorter' ? lanePort(u.lane) : materialPorts('conveyor', transport.turn).output[0]}`,
                        ),
                    )
                  ? 'blocked'
                  : 'moving';
      }
      if (e.transport || sourceBags.has(e.id) || destBags.has(e.id)) this.context.mark(e, true);
    }
  }

  public summary(): TransportSummary {
    const entities = this.entities();
    return {
      connections: this.state.connections.map((c) => ({ ...c })),
      segments: entities.flatMap((e) =>
        e.transport ? [{ id: e.id, ...structuredClone(e.transport) }] : [],
      ),
    };
  }
}

/** Index receiving sides by the occupied cell and facing, then visit each configured exit once. */
function automaticMaterialRoutes(entities: readonly SimulationEntity[]): Route[] {
  const inputs = new Map<string, { entity: SimulationEntity; port: MaterialPort }>();
  const routes: Route[] = [];
  const merges: Route[] = [];
  for (const entity of entities) {
    const building = entity.building;
    if (!building) continue;
    const sides =
      building.buildingId === 'conveyor'
        ? MATERIAL_PORTS
        : materialPorts(building.buildingId).input;
    for (const port of sides) {
      const { cell, direction } = buildingPort(building, port)!;
      inputs.set(`${cell.column},${cell.row},${direction.column},${direction.row}`, {
        entity,
        port,
      });
    }
  }
  for (const source of entities) {
    const building = source.building;
    if (!building) continue;
    for (const output of materialPorts(building.buildingId, source.transport?.turn).output) {
      const { cell, direction } = buildingPort(building, output)!;
      const target = inputs.get(
        `${cell.column + direction.column},${cell.row + direction.row},${-direction.column},${-direction.row}`,
      );
      if (!target || !materialEndpointsAlign(source, output, target.entity, target.port)) continue;
      const route = { from: source.id, output, to: target.entity.id, input: target.port };
      if (
        building.buildingId === 'conveyor' &&
        target.entity.building!.buildingId === 'conveyor' &&
        target.port !== 'back'
      )
        merges.push(route);
      else routes.push(route);
    }
  }
  const backFeeds = new Set(
    routes.filter((route) => route.input === 'back').map((route) => route.to),
  );
  const frontExits = new Set(
    routes.filter((route) => route.output === 'front').map((route) => route.from),
  );
  return routes.concat(
    merges.filter((merge) => backFeeds.has(merge.to) && frontExits.has(merge.to)),
  );
}
