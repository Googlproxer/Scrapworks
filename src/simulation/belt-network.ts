import { isMachineKind } from '@content/factory';
import { acceptsMachineMaterial } from '@content/machine-materials';
import type { SavedBelts } from '@contracts/save-frame';
import type { OpeningCatalogue } from '@content/opening';
import {
  MATERIAL_PORTS,
  materialPorts,
  TRANSPORT_STATUSES,
  SORTER_OUTPUTS,
  transportCapacity,
  transportTravelTicks,
  TRANSPORT_SETTINGS as settings,
} from '@content/transport';
import { isExtractor, isItemStorage, type MachineKind } from '@contracts/factory';
import type { InventoryData, ItemStack } from '@contracts/simulation';
import { requireInvariant as check } from '@contracts/simulation';
import {
  ANY_TRANSPORT_FILTER,
  type BeltUnit,
  type BeltView,
  type MaterialPort,
  type TransitUnit,
  type TransportData,
  type TransportResources,
} from '@contracts/transport';
import { planTransaction } from './domain/inventory';
import type { SimulationEntity } from './opening-context';

const OUTPUTS = SORTER_OUTPUTS.length;
/** Machines have the most receiving sides: two at the back, then left and right. */
const INPUTS = 4;
const NONE = -1;
const NEVER = 0x7fffffff;

const CONVEYOR = 0;
const SORTER = 1;
const STORAGE = 2;
const MACHINE = 3;

/** Filter codes. Items count up from one, so zero can also mean "no item yet". */
const NO_ITEM = 0;
const CLOSED = -1;
const ANY = -2;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const kindOf = ({ building }: SimulationEntity): number =>
  building!.buildingId === 'conveyor'
    ? CONVEYOR
    : building!.buildingId === 'sorter'
      ? SORTER
      : isItemStorage(building!.buildingId)
        ? STORAGE
        : MACHINE;

/** Each output of a building has a lane of its own. A belt has only one, whichever way it turns. */
const outputLane = ({ building }: SimulationEntity, port: MaterialPort): number =>
  building!.buildingId === 'conveyor'
    ? 0
    : materialPorts(building!.buildingId).output.indexOf(port);

export interface BeltNetworkOptions {
  /** Every building that takes part in material routes, ordered by ID. */
  readonly entities: readonly SimulationEntity[];
  readonly state: TransportResources;
  readonly catalogue: OpeningCatalogue;
  readonly stepSeconds: number;
  /** Which extractor a piece of scrap came from, kept across rebuilds. */
  readonly origins: WeakMap<TransitUnit, string>;
  readonly onMachineChanged: (machine: SimulationEntity) => void;
  readonly onExtractorDelivery?: (recycler: SimulationEntity, origin: string) => void;
}

/**
 * Belts, sorters and their connections in flat arrays, for one fixed layout. Building or removing
 * anything means writing the state back to its records and constructing a new network.
 *
 * Waiting costs nothing: units and edges store the tick at which they become ready instead of
 * counting every tick, and targets with nothing due are skipped. Each output feeds one target and each target owns its arbitration, so the
 * order in which targets are visited cannot change a result.
 */
export class BeltNetwork {
  /** Counts steps since construction. Only differences from it are ever read. */
  private now = 0;
  private readonly nodes = new Map<string, number>();
  private readonly entities: readonly SimulationEntity[];

  private readonly kind: Uint8Array;
  private readonly travel: Int32Array;
  private readonly unitBase: Int32Array;
  private readonly unitCount: Uint8Array;
  /** Counts changes to what a belt holds and how it is set, for publishing only those. */
  private readonly revisions: Uint32Array;
  /** Tick of the last offer that no sorter lane could take. */
  private readonly stalledAt: Int32Array;
  private readonly lastAnyLane: Int8Array;
  /** Three codes per node, in sorter lane order. */
  private readonly filters: Int32Array;

  /** Held units, oldest first within each node. */
  private readonly unitItem: Int32Array;
  private readonly unitReady: Int32Array;
  private readonly unitLane: Uint8Array;
  private readonly unitEntry: Uint8Array;
  private readonly unitOrigin: Int32Array;

  /** An edge is its source node times three plus the output lane. */
  private readonly edgeTo: Int32Array;
  private readonly edgeReady: Int32Array;
  private readonly edgeLastItem: Int32Array;
  private readonly edgeEntry: Uint8Array;
  private readonly edgeMerges: Uint8Array;
  /** The edge behind each record in the saved connection list. */
  private readonly recordEdge: Int32Array;

  /** Edges into each node by connection ID, and the last one it accepted from. */
  private readonly inputs: Int32Array;
  private readonly inputCount: Uint8Array;
  private readonly cursor: Int8Array;
  /** The straight feed that goes before side merges, if this node has any. */
  private readonly through: Int32Array;
  private readonly targets: Int32Array;
  /** The next tick at which each target could accept something. */
  private readonly wakeAt: Int32Array;

  private readonly itemCodes = new Map<string, number>();
  private readonly items: string[] = [''];
  private readonly stackLimits: number[] = [0];
  private readonly originCodes = new Map<string, number>();
  private readonly originIds: string[] = [''];
  private readonly scrap: number;
  private readonly accepted = new Map<string, boolean>();

  /** Storage is a source and a target of one bag, so both sides commit after every offer. */
  private readonly storageSpent = new Map<number, InventoryData>();
  private readonly storageReceived = new Map<number, { bag: InventoryData; items: ItemStack[] }>();

  /** Reused for each offer: the units or items an edge could move, and the lanes that fit. */
  private readonly offers = new Int32Array(settings.sorterCapacity * OUTPUTS);
  private readonly lanes = new Int32Array(OUTPUTS);

  public constructor(private readonly options: BeltNetworkOptions) {
    const { entities, state, stepSeconds } = options;
    const size = entities.length;
    this.entities = entities;
    this.scrap = this.itemCode('scrap');
    this.kind = new Uint8Array(size);
    this.travel = new Int32Array(size);
    this.unitBase = new Int32Array(size);
    this.unitCount = new Uint8Array(size);
    this.revisions = new Uint32Array(size);
    this.stalledAt = new Int32Array(size).fill(NONE);
    this.lastAnyLane = new Int8Array(size).fill(NONE);
    this.filters = new Int32Array(size * OUTPUTS).fill(CLOSED);
    this.edgeTo = new Int32Array(size * OUTPUTS).fill(NONE);
    this.edgeReady = new Int32Array(size * OUTPUTS);
    this.edgeLastItem = new Int32Array(size * OUTPUTS);
    this.edgeEntry = new Uint8Array(size * OUTPUTS);
    this.edgeMerges = new Uint8Array(size * OUTPUTS);
    this.inputs = new Int32Array(size * INPUTS);
    this.inputCount = new Uint8Array(size);
    this.cursor = new Int8Array(size).fill(NONE);
    this.through = new Int32Array(size).fill(NONE);
    this.wakeAt = new Int32Array(size);

    let units = 0;
    for (let node = 0; node < size; node++) {
      const entity = entities[node];
      const building = entity.building!;
      this.nodes.set(entity.id, node);
      this.kind[node] = kindOf(entity);
      this.unitBase[node] = units;
      if (!entity.transport) continue;
      this.travel[node] = transportTravelTicks(entity.transport.turn, stepSeconds, building.rise);
      units += transportCapacity(building.buildingId) * (this.kind[node] === SORTER ? OUTPUTS : 1);
    }
    this.unitItem = new Int32Array(units);
    this.unitReady = new Int32Array(units);
    this.unitLane = new Uint8Array(units);
    this.unitEntry = new Uint8Array(units);
    this.unitOrigin = new Int32Array(units);
    for (let node = 0; node < size; node++) this.readNode(node);

    this.recordEdge = new Int32Array(state.connections.length);
    this.connect(state);
    this.targets = Int32Array.from(this.kind.keys()).filter((node) => this.inputCount[node] > 0);
  }

  private connect({ connections, cursors }: TransportResources): void {
    const ids: string[] = [];
    connections.forEach((record, index) => {
      const from = this.nodes.get(record.from)!;
      const to = this.nodes.get(record.to)!;
      const edge = from * OUTPUTS + outputLane(this.entities[from], record.output);
      this.recordEdge[index] = edge;
      ids[edge] = record.id;
      this.edgeTo[edge] = to;
      this.edgeReady[edge] = this.now + record.cooldown;
      this.edgeLastItem[edge] = record.lastItem === null ? NO_ITEM : this.itemCode(record.lastItem);
      if (this.kind[to] === CONVEYOR && record.input !== 'back')
        this.edgeEntry[edge] = MATERIAL_PORTS.indexOf(record.input as never) + 1;
      this.edgeMerges[edge] = +(
        this.kind[to] === CONVEYOR &&
        this.kind[from] === CONVEYOR &&
        (record.input === 'left' || record.input === 'right')
      );
      // Insertion keeps each short input list in connection ID order.
      const base = to * INPUTS;
      let at = this.inputCount[to]++;
      check(at < INPUTS, 'Too many material inputs');
      for (; at > 0 && compare(ids[this.inputs[base + at - 1]], record.id) > 0; at--)
        this.inputs[base + at] = this.inputs[base + at - 1];
      this.inputs[base + at] = edge;
    });
    for (let node = 0; node < this.entities.length; node++) {
      const cursor = cursors[this.entities[node].id] as string | undefined;
      let merges = false;
      let straight = NONE;
      for (let at = 0; at < this.inputCount[node]; at++) {
        const edge = this.inputs[node * INPUTS + at];
        if (ids[edge] === cursor) this.cursor[node] = at;
        if (this.edgeMerges[edge]) merges = true;
        else if (this.kind[node] === CONVEYOR && !this.edgeEntry[edge]) straight = edge;
      }
      if (merges) this.through[node] = straight;
    }
  }

  private itemCode(item: string): number {
    let code = this.itemCodes.get(item);
    if (code === undefined) {
      code = this.items.push(item) - 1;
      this.itemCodes.set(item, code);
      const { items } = this.options.catalogue.content;
      this.stackLimits.push(Object.hasOwn(items, item) ? items[item].stackLimit : 0);
    }
    return code;
  }

  private originCode(origin: string | undefined): number {
    if (origin === undefined) return 0;
    let code = this.originCodes.get(origin);
    if (code === undefined) {
      code = this.originIds.push(origin) - 1;
      this.originCodes.set(origin, code);
    }
    return code;
  }

  /** Take over one belt's record, after a command edited it or when the network is built. */
  private readNode(node: number): void {
    const transport = this.entities[node].transport;
    if (!transport) return;
    this.revisions[node]++;
    for (let lane = 0; lane < OUTPUTS; lane++) {
      const filter = transport.filters[lane] ?? null;
      this.filters[node * OUTPUTS + lane] =
        filter === null ? CLOSED : filter === ANY_TRANSPORT_FILTER ? ANY : this.itemCode(filter);
    }
    this.lastAnyLane[node] = transport.lastAnyLane ?? NONE;
    this.unitCount[node] = 0;
    for (const unit of transport.units)
      this.append(
        node,
        this.itemCode(unit.item),
        unit.lane,
        this.now + Math.max(0, this.travel[node] - unit.progress),
        unit.entry ? MATERIAL_PORTS.indexOf(unit.entry) + 1 : 0,
        this.originCode(this.options.origins.get(unit)),
      );
  }

  public read(id: string): void {
    const node = this.nodes.get(id);
    if (node === undefined) return;
    this.readNode(node);
    this.wakeAround(node, this.now);
  }

  /** A machine's stock, recipe or switch changed outside the belt step. */
  public stockChanged(id: string): void {
    const node = this.nodes.get(id);
    if (node !== undefined) this.wakeAround(node, this.now);
  }

  /** Something changed here, so both this building and those it feeds may have work. */
  private wakeAround(node: number, tick: number): void {
    this.wake(node, tick);
    for (let lane = 0; lane < OUTPUTS; lane++) {
      const target = this.edgeTo[node * OUTPUTS + lane];
      if (target !== NONE) this.wake(target, tick);
    }
  }

  /** The current state of one belt as a detached record. */
  private detach(node: number): TransportData {
    const { turn, filters } = this.entities[node].transport!;
    const units: TransitUnit[] = [];
    const base = this.unitBase[node];
    for (let at = base; at < base + this.unitCount[node]; at++) {
      const unit: TransitUnit = {
        item: this.items[this.unitItem[at]],
        lane: this.unitLane[at],
        progress: this.travel[node] - Math.max(0, this.unitReady[at] - this.now),
      };
      if (this.unitEntry[at]) unit.entry = MATERIAL_PORTS[this.unitEntry[at] - 1];
      units.push(unit);
    }
    const lastAnyLane = this.lastAnyLane[node];
    return {
      turn,
      filters: [...filters],
      units,
      status: this.status(node),
      ...(lastAnyLane === NONE ? {} : { lastAnyLane }),
    };
  }

  private writeNode(node: number): void {
    const transport = this.entities[node].transport;
    if (!transport) return;
    const { units, status, lastAnyLane } = this.detach(node);
    const base = this.unitBase[node];
    units.forEach((unit, at) => {
      const origin = this.unitOrigin[base + at];
      if (origin) this.options.origins.set(unit, this.originIds[origin]);
    });
    transport.units = units;
    transport.status = status;
    if (lastAnyLane !== undefined) transport.lastAnyLane = lastAnyLane;
  }

  /** Bring one belt's record up to date. A belt placed since the last step has only its record. */
  public write(id: string): void {
    const node = this.nodes.get(id);
    if (node !== undefined) this.writeNode(node);
  }

  /** Bring every connection record up to date. */
  public writeConnections(): void {
    const { connections, cursors } = this.options.state;
    connections.forEach((record, index) => {
      const edge = this.recordEdge[index];
      record.cooldown = this.cooldown(edge);
      record.lastItem = this.items[this.edgeLastItem[edge]] || null;
      const to = this.edgeTo[edge];
      if (this.cursor[to] !== NONE && this.inputs[to * INPUTS + this.cursor[to]] === edge)
        cursors[record.to] = record.id;
    });
  }

  /** Copy everything that changes as belts run. The save worker reads it without this network. */
  public copy(): SavedBelts {
    const size = this.entities.length;
    const status = new Uint8Array(size);
    for (let node = 0; node < size; node++)
      if (this.unitCount[node] || this.stalledAt[node] === this.now)
        status[node] = TRANSPORT_STATUSES.indexOf(this.status(node));
    const links = this.recordEdge.length;
    const cooldown = new Int32Array(links);
    const lastItem = new Int32Array(links);
    const latest = new Uint8Array(links);
    for (let link = 0; link < links; link++) {
      const edge = this.recordEdge[link];
      cooldown[link] = this.cooldown(edge);
      lastItem[link] = this.edgeLastItem[edge];
      const to = this.edgeTo[edge];
      if (this.cursor[to] !== NONE && this.inputs[to * INPUTS + this.cursor[to]] === edge)
        latest[link] = 1;
    }
    return {
      now: this.now,
      items: [...this.items],
      status,
      lastAnyLane: this.lastAnyLane.slice(),
      counts: this.unitCount.slice(),
      item: this.unitItem.slice(),
      ready: this.unitReady.slice(),
      lane: this.unitLane.slice(),
      entry: this.unitEntry.slice(),
      cooldown,
      lastItem,
      latest,
    };
  }

  public writeAll(): void {
    for (let node = 0; node < this.entities.length; node++) this.writeNode(node);
    this.writeConnections();
  }

  /** Steps since construction, the time that `belt` places its items in. */
  public get clock(): number {
    return this.now;
  }

  public revision(node: number): number {
    return this.revisions[node];
  }

  /** One belt as the interface sees it, with times counted from the given tick. */
  public belt(node: number, tick: number): BeltView {
    const { id, transport } = this.entities[node];
    const units: BeltUnit[] = [];
    const base = this.unitBase[node];
    for (let at = base; at < base + this.unitCount[node]; at++)
      units.push({
        item: this.items[this.unitItem[at]],
        lane: this.unitLane[at],
        arrives: tick + this.unitReady[at] - this.now,
        ...(this.unitEntry[at] ? { entry: MATERIAL_PORTS[this.unitEntry[at] - 1] } : {}),
      });
    return {
      id,
      turn: transport!.turn,
      filters: [...transport!.filters],
      units,
      status: this.status(node),
    };
  }

  private cooldown(edge: number): number {
    return Math.max(0, this.edgeReady[edge] - this.now);
  }

  /** A full cooldown is only ever seen in the tick that set it. */
  private moved(edge: number): boolean {
    return this.edgeTo[edge] !== NONE && this.edgeReady[edge] - this.now === settings.intervalTicks;
  }

  private takes(filter: number, item: number): boolean {
    return filter === item || filter === ANY;
  }

  private accepts(node: number, item: number): boolean {
    const kind = this.kind[node];
    if (kind === CONVEYOR) return true;
    if (kind === SORTER) {
      const base = node * OUTPUTS;
      return (
        this.takes(this.filters[base], item) ||
        this.takes(this.filters[base + 1], item) ||
        this.takes(this.filters[base + 2], item)
      );
    }
    const { building, machine } = this.entities[node];
    const { buildingId } = building!;
    if (!machine || !isMachineKind(buildingId)) return false;
    return this.machineAccepts(buildingId, kind === STORAGE ? null : machine.recipe, item);
  }

  private machineAccepts(machine: MachineKind, recipe: string | null, item: number): boolean {
    const key = `${machine}|${recipe}|${item}`;
    let accepted = this.accepted.get(key);
    if (accepted === undefined) {
      accepted = acceptsMachineMaterial(machine, recipe, this.options.catalogue, this.items[item]);
      this.accepted.set(key, accepted);
    }
    return accepted;
  }

  /** List the lanes an item may use and count them. The exact filter goes first, then Any in turn. */
  private findLanes(sorter: number, item: number): number {
    const { lanes } = this;
    let count = 0;
    for (let offset = 1; offset <= OUTPUTS; offset++) {
      const lane = (this.lastAnyLane[sorter] + offset) % OUTPUTS;
      const slot = sorter * OUTPUTS + lane;
      const filter = this.filters[slot];
      if (!this.takes(filter, item)) continue;
      const target = this.edgeTo[slot];
      if (target === NONE || !this.accepts(target, item)) continue;
      let at = count++;
      if (filter !== ANY) for (; at > 0; at--) lanes[at] = lanes[at - 1];
      lanes[at] = lane;
    }
    return count;
  }

  /** The bag a machine sends from. Closed storage sends nothing. */
  private outbound(node: number): InventoryData | undefined {
    const { machine } = this.entities[node];
    if (this.kind[node] !== STORAGE) return machine?.output;
    return machine!.enabled ? (this.storageSpent.get(node) ?? machine!.input) : undefined;
  }

  /** Whether an edge's source holds anything that was there when this tick began. */
  private hasStock(edge: number): boolean {
    const source = Math.floor(edge / OUTPUTS);
    if (this.kind[source] > SORTER) return !!this.outbound(source)?.slots.some(Boolean);
    const lane = edge % OUTPUTS;
    const base = this.unitBase[source];
    for (let at = base; at < base + this.unitCount[source]; at++)
      if (this.unitLane[at] === lane && this.unitReady[at] - this.now < this.travel[source])
        return true;
    return false;
  }

  /** Space is judged on what the lane held when the tick began, plus arrivals. */
  private hasRoom(node: number, lane: number, capacity: number): boolean {
    let held = this.moved(node * OUTPUTS + lane) ? 1 : 0;
    const base = this.unitBase[node];
    for (let at = base; at < base + this.unitCount[node]; at++)
      if (this.unitLane[at] === lane) held++;
    return held < capacity;
  }

  private conveyorHasRoom(target: number, edge: number): boolean {
    const through = this.through[target];
    // Reserve the last slot for through traffic even while its edge is cooling down.
    const reserved = through !== NONE && this.edgeMerges[edge] && this.hasStock(through) ? 1 : 0;
    return this.hasRoom(target, 0, settings.capacity - reserved);
  }

  /** The sorter lane for an item, or none. */
  private sorterLane(target: number, item: number): number {
    const count = this.findLanes(target, item);
    if (!count) this.stalledAt[target] = this.now;
    for (let at = 0; at < count; at++)
      if (this.hasRoom(target, this.lanes[at], settings.sorterCapacity)) return this.lanes[at];
    return NONE;
  }

  private append(
    node: number,
    item: number,
    lane: number,
    ready: number,
    entry: number,
    origin: number,
  ): void {
    this.revisions[node]++;
    const at = this.unitBase[node] + this.unitCount[node]++;
    this.unitItem[at] = item;
    this.unitLane[at] = lane;
    this.unitReady[at] = ready;
    this.unitEntry[at] = entry;
    this.unitOrigin[at] = origin;
  }

  private wake(target: number, tick: number): void {
    if (tick < this.wakeAt[target]) this.wakeAt[target] = tick;
  }

  /** Rest a target until something it waits for is due. */
  private rest(target: number): void {
    let next = NEVER;
    const base = target * INPUTS;
    for (let at = base; at < base + this.inputCount[target]; at++) {
      const edge = this.inputs[at];
      let due = Math.max(this.edgeReady[edge], this.nextUnit(edge));
      // Belts and sorters try a refused item again every tick. Machines report when they gain
      // room, so only an item that has yet to arrive can change their answer.
      if (due <= this.now)
        due = this.kind[target] > SORTER ? this.nextUnit(edge, this.now) : this.now + 1;
      next = Math.min(next, due);
    }
    // A full belt also waits for its own departure, which wakes it.
    if (this.kind[target] === CONVEYOR && this.unitCount[target] >= settings.capacity) next = NEVER;
    this.wakeAt[target] = next;
  }

  /** When an edge's source next has something to offer, going by what it holds now. */
  private nextUnit(edge: number, after = NONE): number {
    const source = Math.floor(edge / OUTPUTS);
    if (this.kind[source] > SORTER) return after === NONE && this.hasStock(edge) ? 0 : NEVER;
    const lane = edge % OUTPUTS;
    const base = this.unitBase[source];
    let next = NEVER;
    for (let at = base; at < base + this.unitCount[source]; at++)
      if (this.unitLane[at] === lane && this.unitReady[at] > after)
        next = Math.min(next, this.unitReady[at]);
    return next;
  }

  private removeUnit(node: number, at: number): void {
    this.revisions[node]++;
    const last = this.unitBase[node] + --this.unitCount[node];
    for (; at < last; at++) {
      this.unitItem[at] = this.unitItem[at + 1];
      this.unitLane[at] = this.unitLane[at + 1];
      this.unitReady[at] = this.unitReady[at + 1];
      this.unitEntry[at] = this.unitEntry[at + 1];
      this.unitOrigin[at] = this.unitOrigin[at + 1];
    }
  }

  /** Put one item into the target, if it has a place for it. */
  private deliver(target: number, edge: number, item: number, origin: number): boolean {
    const kind = this.kind[target];
    if (kind === CONVEYOR || kind === SORTER) {
      let lane = 0;
      if (kind === SORTER) {
        lane = this.sorterLane(target, item);
        if (lane === NONE) return false;
        if (this.filters[target * OUTPUTS + lane] === ANY) this.lastAnyLane[target] = lane;
      } else if (!this.conveyorHasRoom(target, edge)) return false;
      const ready = this.now + this.travel[target];
      this.append(target, item, lane, ready, this.edgeEntry[edge], origin);
      const next = this.edgeTo[target * OUTPUTS + lane];
      if (next !== NONE) this.wake(next, ready);
      return true;
    }
    if (!this.accepts(target, item)) return false;
    const entity = this.entities[target];
    if (kind === STORAGE) return this.store(target, item);
    if (!this.addOne(entity.machine!.input, item)) return false;
    this.options.onMachineChanged(entity);
    if (origin && entity.building!.buildingId === 'recycler')
      this.options.onExtractorDelivery?.(entity, this.originIds[origin]);
    return true;
  }

  private store(target: number, item: number): boolean {
    const stack = { item: this.items[item], quantity: 1 };
    const received = this.storageReceived.get(target);
    const slots = planTransaction(
      received?.bag ?? this.entities[target].machine!.input,
      [],
      [stack],
      this.options.catalogue.content,
    );
    if (!slots) return false;
    this.storageReceived.set(target, {
      bag: { slots },
      items: [...(received?.items ?? []), stack],
    });
    return true;
  }

  private addOne({ slots }: InventoryData, item: number): boolean {
    const name = this.items[item];
    let empty = NONE;
    for (let at = 0; at < slots.length; at++) {
      const slot = slots[at];
      if (!slot) {
        if (empty === NONE) empty = at;
      } else if (slot.item === name && slot.quantity < this.stackLimits[item]) {
        slot.quantity++;
        return true;
      }
    }
    if (empty === NONE) return false;
    slots[empty] = { item: name, quantity: 1 };
    return true;
  }

  private removeOne({ slots }: InventoryData, item: string): void {
    const at = slots.findIndex((slot) => slot?.item === item);
    if (--slots[at]!.quantity === 0) slots[at] = null;
  }

  private offerUnits(target: number, edge: number): boolean {
    const source = Math.floor(edge / OUTPUTS);
    const lane = edge % OUTPUTS;
    const base = this.unitBase[source];
    // Keep each sorter lane in order, including when its input is a belt with mixed stock.
    const firstOnly = this.kind[source] === SORTER || this.kind[target] === SORTER;
    const { offers } = this;
    let count = 0;
    let last = NONE;
    for (let at = base; at < base + this.unitCount[source]; at++) {
      if (this.unitReady[at] > this.now || this.unitLane[at] !== lane) continue;
      if (last === NONE && this.unitItem[at] === this.edgeLastItem[edge]) last = count;
      offers[count++] = at;
      if (firstOnly) {
        last = NONE;
        break;
      }
    }
    for (let turn = 1; turn <= count; turn++) {
      const at = offers[(last + turn) % count];
      const item = this.unitItem[at];
      if (!this.deliver(target, edge, item, this.unitOrigin[at])) continue;
      this.removeUnit(source, at);
      this.wake(source, this.now + 1);
      this.edgeLastItem[edge] = item;
      return true;
    }
    return false;
  }

  private offerStock(target: number, edge: number): boolean {
    const source = Math.floor(edge / OUTPUTS);
    const bag = this.outbound(source);
    if (!bag?.slots.some(Boolean)) return false;
    // A full belt refuses every item, so skip sorting the machine's stock.
    if (this.kind[target] === CONVEYOR && !this.conveyorHasRoom(target, edge)) return false;
    const names: string[] = [];
    for (const slot of bag.slots) if (slot && !names.includes(slot.item)) names.push(slot.item);
    names.sort(compare);
    const last = names.indexOf(this.items[this.edgeLastItem[edge]]);
    const entity = this.entities[source];
    for (let turn = 1; turn <= names.length; turn++) {
      const name = names[(last + turn) % names.length];
      const item = this.itemCode(name);
      const origin =
        item === this.scrap && isExtractor(entity.building!.buildingId)
          ? this.originCode(entity.id)
          : 0;
      if (!this.deliver(target, edge, item, origin)) continue;
      if (this.kind[source] === STORAGE)
        this.storageSpent.set(source, {
          slots: planTransaction(
            bag,
            [{ item: name, quantity: 1 }],
            [],
            this.options.catalogue.content,
          )!,
        });
      else {
        this.removeOne(bag, name);
        this.options.onMachineChanged(entity);
      }
      this.edgeLastItem[edge] = item;
      return true;
    }
    return false;
  }

  private tryEdge(target: number, edge: number): boolean {
    if (this.edgeReady[edge] > this.now) return false;
    const moved =
      this.kind[Math.floor(edge / OUTPUTS)] <= SORTER
        ? this.offerUnits(target, edge)
        : this.offerStock(target, edge);
    if (moved) this.edgeReady[edge] = this.now + settings.intervalTicks;
    return moved;
  }

  public step(): void {
    this.now++;
    const { wakeAt, now } = this;
    for (const target of this.targets) {
      if (wakeAt[target] > now) continue;
      if (this.kind[target] === STORAGE && !this.entities[target].machine!.enabled) continue;
      const count = this.inputCount[target];
      const base = target * INPUTS;
      const first = this.cursor[target] + 1;
      const through = this.through[target];
      let served = NONE;
      if (through !== NONE && this.tryEdge(target, through)) served = through;
      for (let turn = 0; turn < count; turn++) {
        const edge = this.inputs[base + ((first + turn) % count)];
        if (edge !== through && this.tryEdge(target, edge)) served = edge;
      }
      this.rest(target);
      if (served === NONE) continue;
      for (let at = 0; at < count; at++)
        if (this.inputs[base + at] === served) this.cursor[target] = at;
    }
    this.commitStorage();
  }

  private commitStorage(): void {
    for (const [node, received] of this.storageReceived) {
      const entity = this.entities[node];
      const spent = this.storageSpent.get(node);
      // Space was reserved against the opening stock, so removals can only make more room.
      entity.machine!.input = spent
        ? { slots: planTransaction(spent, [], received.items, this.options.catalogue.content)! }
        : received.bag;
      this.options.onMachineChanged(entity);
      this.wakeAround(node, this.now + 1);
    }
    for (const [node, spent] of this.storageSpent) {
      if (this.storageReceived.has(node)) continue;
      this.entities[node].machine!.input = spent;
      this.options.onMachineChanged(this.entities[node]);
      this.wake(node, this.now + 1);
    }
    this.storageReceived.clear();
    this.storageSpent.clear();
  }

  public status(node: number): TransportData['status'] {
    if (this.stalledAt[node] === this.now) return 'incompatible';
    const count = this.unitCount[node];
    if (!count) return 'idle';
    const exits = node * OUTPUTS;
    if (
      this.edgeTo[exits] === NONE &&
      this.edgeTo[exits + 1] === NONE &&
      this.edgeTo[exits + 2] === NONE
    )
      return 'disconnected';
    let blocked = false;
    const base = this.unitBase[node];
    for (let at = base; at < base + count; at++) {
      if (this.unitReady[at] > this.now) continue;
      const edge = exits + this.unitLane[at];
      const target = this.edgeTo[edge];
      if (target !== NONE) {
        const item = this.unitItem[at];
        const fits =
          this.kind[target] === SORTER
            ? this.findLanes(target, item) > 0
            : this.accepts(target, item);
        if (!fits) return 'incompatible';
      }
      if (!this.moved(edge)) blocked = true;
    }
    return blocked ? 'blocked' : 'moving';
  }
}
