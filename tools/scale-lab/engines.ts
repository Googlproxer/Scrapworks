/**
 * Three prototypes of the same factory: `lanes` copies of
 * storage > `run` belts > fabricator > `run` belts > storage, with one turbine per `perNet` lanes.
 * Rules follow src/simulation/transport.ts: 5 ticks per belt, one item per 10 ticks per edge, two
 * items per belt. Sorters, merges, water and mixed items are absent, so treat these as upper bounds.
 */
export interface Engine {
  step(): void;
  readonly made: () => number;
  readonly delivered: () => number;
  readonly bytes: () => number;
}

export interface Shape {
  lanes: number;
  run: number;
  perNet: number;
  recipeTicks: number;
  /** Plates per source; Infinity keeps lines fed. */
  source: number;
  /** Plates already waiting in each fabricator. */
  primed: number;
  /** Place machines randomly in memory and stagger starts, as a hand-built factory would. */
  scatter?: boolean;
}

/** Repeatable layout shared with the Rust port: machine index and start delay for each lane. */
export function scatter(s: Shape): { fab: Int32Array; laneOf: Int32Array; delay: Int32Array } {
  const fab = Int32Array.from({ length: s.lanes }, (_, i) => i);
  const delay = new Int32Array(s.lanes);
  let state = 2463534242;
  const random = (n: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % n;
  };
  if (s.scatter)
    for (let i = s.lanes - 1; i >= 0; i--) {
      const j = random(i + 1);
      [fab[i], fab[j]] = [fab[j], fab[i]];
      delay[i] = random(80);
    }
  const laneOf = new Int32Array(s.lanes);
  fab.forEach((m, lane) => (laneOf[m] = lane));
  return { fab, laneOf, delay };
}

export const entitiesPerLane = (s: Shape) => 2 * s.run + 3 + 1 / s.perNet;

const TRAVEL = 5, INTERVAL = 10, SLOTS = 400, SINK = 800, WATTS = 80;

/** Every fabricator and power network, in dense arrays. Shared by both transport models. */
class Machines {
  readonly input: Int32Array;
  readonly output: Int32Array;
  readonly remaining: Float64Array;
  readonly net: Int32Array;
  readonly demand: Float64Array;
  readonly fraction: Float64Array;
  readonly active: Int32Array;
  readonly pending: Uint8Array;
  readonly listed: Uint8Array;
  count = 0;
  made = 0;
  readonly s: Shape;
  constructor(s: Shape) {
    this.s = s;
    const n = s.lanes, nets = Math.ceil(n / s.perNet);
    this.input = new Int32Array(n).fill(s.primed);
    this.output = new Int32Array(n);
    this.remaining = new Float64Array(n);
    this.net = Int32Array.from({ length: n }, (_, i) => Math.floor(i / s.perNet));
    this.demand = new Float64Array(nets);
    this.fraction = new Float64Array(nets);
    this.active = new Int32Array(n);
    this.pending = new Uint8Array(n);
    this.listed = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.wake(i);
  }
  wake(i: number) {
    if (this.listed[i]) return;
    this.listed[i] = 1;
    this.active[this.count++] = i;
  }
  /** Sweep only machines that hold work. `outputReady` and `inputFreed` wake sleeping belts. */
  step(tick: number, outputReady: (i: number) => void, inputFreed: (i: number) => void) {
    const { active, remaining, net, demand, fraction, input, output, pending, listed, s } = this;
    demand.fill(0);
    let kept = 0;
    for (let a = 0; a < this.count; a++) {
      const i = active[a];
      if (pending[i]) {
        if (output[i] >= SLOTS) { listed[i] = 0; continue; }
        pending[i] = 0;
        if (output[i]++ === 0) outputReady(i);
        remaining[i] = 0;
      }
      if (remaining[i] === 0) {
        if (input[i] < 2) { listed[i] = 0; continue; }
        if (input[i] >= SLOTS - 1) inputFreed(i);
        input[i] -= 2;
        remaining[i] = s.recipeTicks;
      }
      demand[net[i]] += WATTS;
      active[kept++] = i;
    }
    this.count = kept;
    const supply = 250 + 250 * (0.5 + 0.5 * Math.sin(tick / 380) * Math.sin(tick / 620));
    for (let n = 0; n < demand.length; n++) fraction[n] = demand[n] ? Math.min(1, supply / demand[n]) : 0;
    for (let a = 0; a < kept; a++) {
      const i = active[a];
      const left = remaining[i] - fraction[net[i]];
      if (left > 1e-7) { remaining[i] = left; continue; }
      this.made++;
      if (output[i] >= SLOTS) { pending[i] = 1; remaining[i] = 1e-9; continue; }
      remaining[i] = 0;
      if (output[i]++ === 0) outputReady(i);
    }
  }
  bytes() {
    return [this.input, this.output, this.remaining, this.net, this.demand, this.fraction, this.active, this.pending, this.listed]
      .reduce((n, a) => n + a.byteLength, 0);
  }
}

/** Same rules as today, every belt visited every tick, stored in flat arrays. */
export class DenseEngine implements Engine {
  private tick = 0;
  private readonly machines: Machines;
  private readonly source: Float64Array;
  private readonly sink: Int32Array;
  private readonly count: Uint8Array;
  private readonly first: Int8Array;
  private readonly second: Int8Array;
  private readonly items: Uint16Array;
  /** Edge i feeds belt i; two extra edges per lane leave the last belts. */
  private readonly cooldown: Uint8Array;
  private readonly s: Shape;
  private readonly fab: Int32Array;
  private arrived = 0;
  constructor(s: Shape) {
    this.s = s;
    this.machines = new Machines(s);
    const { fab, delay } = scatter(s);
    this.fab = fab;
    const belts = s.lanes * s.run * 2;
    this.source = new Float64Array(s.lanes).fill(s.source);
    this.sink = new Int32Array(s.lanes);
    this.count = new Uint8Array(belts);
    this.first = new Int8Array(belts);
    this.second = new Int8Array(belts);
    this.items = new Uint16Array(belts * 2);
    this.cooldown = new Uint8Array(belts + s.lanes * 2).fill(INTERVAL);
    delay.forEach((d, lane) => (this.cooldown[lane * 2 * (s.run + 1)] += d));
  }
  step() {
    const { s, count, first, second, cooldown, machines, source, sink } = this;
    const { run, lanes } = s;
    this.tick++;
    let belt = 0, edge = 0;
    const put = (b: number) => {
      // Entered this tick: starts one short because the sweep has yet to reach it.
      if (count[b]++) second[b] = -1;
      else first[b] = -1;
    };
    for (let lane = 0; lane < lanes; lane++) {
      const m = this.fab[lane];
      for (let side = 0; side < 2; side++) {
        if (cooldown[edge]) cooldown[edge]--;
        if (!cooldown[edge] && count[belt] < 2 && (side ? machines.output[m] : source[lane]) > 0) {
          if (side) { machines.output[m]--; machines.wake(m); } else source[lane]--;
          put(belt);
          cooldown[edge] = INTERVAL;
        }
        edge++;
        for (let k = 0; k < run; k++, belt++, edge++) {
          if (cooldown[edge]) cooldown[edge]--;
          const n = count[belt];
          if (!n) continue;
          if (first[belt] < TRAVEL) first[belt]++;
          if (n === 2 && second[belt] < TRAVEL) second[belt]++;
          if (first[belt] < TRAVEL || cooldown[edge]) continue;
          if (k < run - 1) {
            if (count[belt + 1] >= 2) continue;
            put(belt + 1);
          } else if (side) {
            if (sink[lane] >= SINK && s.source !== Infinity) continue;
            sink[lane]++;
            this.arrived++;
          } else {
            if (machines.input[m] >= SLOTS) continue;
            machines.input[m]++;
            machines.wake(m);
          }
          count[belt]--;
          first[belt] = second[belt];
          cooldown[edge] = INTERVAL;
        }
      }
    }
    machines.step(this.tick, () => {}, () => {});
  }
  made = () => this.machines.made;
  delivered = () => this.arrived;
  bytes = () => this.machines.bytes() + [this.source, this.sink, this.count, this.first, this.second, this.items, this.cooldown]
    .reduce((n, a) => n + a.byteLength, 0);
}

const WHEEL = 256, NEVER = 0;

/**
 * Joined belts become one line holding the tick each item entered. Each line has two events, its
 * next entry and its next exit, on a timing wheel; everything between them is arithmetic. An event
 * with nothing to do sleeps until its neighbour wakes it.
 */
export class LineEngine implements Engine {
  private tick = 0;
  private readonly machines: Machines;
  private readonly source: Float64Array;
  private readonly sink: Int32Array;
  private readonly head: Uint16Array;
  private readonly count: Uint16Array;
  private readonly entered: Int32Array;
  private readonly items: Uint16Array;
  /** Earliest tick for each event (line * 2 is entry, line * 2 + 1 is exit). */
  private readonly readyAt: Int32Array;
  private readonly wakeAt: Int32Array;
  private readonly next: Int32Array;
  private readonly bucket = new Int32Array(WHEEL).fill(-1);
  private readonly s: Shape;
  private readonly capacity: number;
  private readonly travel: number;
  private readonly fab: Int32Array;
  private readonly laneOf: Int32Array;
  private arrived = 0;
  /** Events handled, for the cost explanation. */
  visits = 0;
  constructor(s: Shape) {
    this.s = s;
    this.machines = new Machines(s);
    const { fab, laneOf, delay } = scatter(s);
    this.fab = fab;
    this.laneOf = laneOf;
    const lines = s.lanes * 2;
    this.capacity = s.run * 2;
    this.travel = s.run * TRAVEL;
    this.source = new Float64Array(s.lanes).fill(s.source);
    this.sink = new Int32Array(s.lanes);
    this.head = new Uint16Array(lines);
    this.count = new Uint16Array(lines);
    this.entered = new Int32Array(lines * this.capacity);
    this.items = new Uint16Array(lines * this.capacity);
    this.readyAt = new Int32Array(lines * 2).fill(INTERVAL);
    this.wakeAt = new Int32Array(lines * 2);
    this.next = new Int32Array(lines * 2);
    for (let i = 0; i < lines; i++) this.schedule(i * 2, INTERVAL + (i & 1 ? 0 : delay[i >> 1]));
  }
  private schedule(event: number, at: number) {
    this.wakeAt[event] = at;
    this.next[event] = this.bucket[at % WHEEL];
    this.bucket[at % WHEEL] = event;
  }
  private rouse(event: number) {
    if (this.wakeAt[event] === NEVER) this.schedule(event, Math.max(this.tick + 1, this.readyAt[event]));
  }
  private enter(line: number) {
    const { machines, count, capacity, tick } = this;
    const lane = line >> 1, side = line & 1;
    // A full line wakes this event when a hole reaches its start.
    if (count[line] >= capacity) return;
    if (side) {
      if (machines.output[this.fab[lane]] <= 0) return;
      machines.output[this.fab[lane]]--;
      machines.wake(this.fab[lane]);
    } else {
      if (this.source[lane] <= 0) return;
      this.source[lane]--;
    }
    let slot = this.head[line] + count[line];
    if (slot >= capacity) slot -= capacity;
    this.entered[line * capacity + slot] = tick;
    if (count[line]++ === 0) {
      const exit = line * 2 + 1;
      this.readyAt[exit] = Math.max(this.readyAt[exit], tick + this.travel);
      this.rouse(exit);
    }
    this.readyAt[line * 2] = tick + INTERVAL;
    this.schedule(line * 2, tick + INTERVAL);
  }
  private leave(line: number) {
    const { machines, count, head, capacity, tick } = this;
    const lane = line >> 1;
    if (!count[line]) return;
    if (line & 1) {
      if (this.sink[lane] >= SINK && this.s.source !== Infinity) return;
      this.sink[lane]++;
      this.arrived++;
    } else {
      if (machines.input[this.fab[lane]] >= SLOTS) return;
      machines.input[this.fab[lane]]++;
      machines.wake(this.fab[lane]);
    }
    if (count[line]-- === capacity) {
      const entry = line * 2;
      this.readyAt[entry] = Math.max(this.readyAt[entry], tick + this.s.run);
      this.rouse(entry);
    }
    head[line] = head[line] + 1 === capacity ? 0 : head[line] + 1;
    const at = tick + INTERVAL, exit = line * 2 + 1;
    this.readyAt[exit] = at;
    if (count[line]) this.schedule(exit, Math.max(at, this.entered[line * capacity + head[line]] + this.travel));
  }
  private readonly outputReady = (i: number) => this.rouse(this.laneOf[i] * 4 + 2);
  private readonly inputFreed = (i: number) => this.rouse(this.laneOf[i] * 4 + 1);
  step() {
    const tick = ++this.tick;
    let event = this.bucket[tick % WHEEL];
    this.bucket[tick % WHEEL] = -1;
    while (event >= 0) {
      const next = this.next[event];
      this.wakeAt[event] = NEVER;
      this.visits++;
      if (event & 1) this.leave(event >> 1);
      else this.enter(event >> 1);
      event = next;
    }
    this.machines.step(tick, this.outputReady, this.inputFreed);
  }
  made = () => this.machines.made;
  delivered = () => this.arrived;
  bytes = () => this.machines.bytes() + [this.source, this.sink, this.head, this.count, this.entered, this.items, this.readyAt, this.wakeAt, this.next]
    .reduce((n, a) => n + a.byteLength, 0);
}
