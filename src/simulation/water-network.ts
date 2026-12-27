import {
  ENVIRONMENT_SETTINGS as settings,
  fluidPortCardinal,
  needsCleanWater,
} from '@content/environment';
import type { FluidConnection, WaterBatch, WaterFlow } from '@contracts/environment';
import type { MaterialPort } from '@contracts/transport';
import type { SimulationEntity } from './opening-context';
import {
  addWater,
  dropEmpty,
  isCleanWater,
  pourWater,
  waterCapacity,
  waterSpace,
  waterVolume,
} from './water';

const epsilon = 1e-8;
const DIRECTIONS = ['north', 'east', 'south', 'west'];

/** Anything that holds water as one body: a building, or a run of plain pipes at one level. */
interface Vessel {
  readonly kind: string;
  /** One building, or every pipe in the run in ID order. */
  readonly entities: readonly SimulationEntity[];
  readonly cells: Cell[];
  /** What each pipe of a run holds. Buildings keep their water in their own record. */
  share: WaterBatch[];
  /** The pipes' records are older than `share`. */
  outdated: boolean;
}

/** A building that water can enter or leave through, with its part in the current tick. */
interface Cell {
  readonly vessel: Vessel;
  readonly entity: SimulationEntity;
  /** What this tick began with, less what was sent. A building's own batches, or a pipe's copy. */
  available: WaterBatch[];
  arrivals: WaterBatch[];
  space: number;
  budget: number;
  /** Litres that crossed this building's ports in the last tick. */
  inflow: number;
  outflow: number;
  offers: number;
  proposed: number;
  fraction: number;
}

/** One direction that water may take through a connection. */
interface Link {
  readonly from: Cell;
  readonly to: Cell;
  readonly output: MaterialPort;
  limit: number;
  amount: number;
}

interface TwoWay {
  readonly forward: Link;
  readonly backward: Link;
}

/** Buildings joined by two-way connections, which share one sense of up- and downstream. */
interface Line {
  /** Where one-way connections bring water in. */
  readonly feeds: readonly { readonly source: Cell; readonly into: SimulationEntity }[];
  readonly twoWay: readonly TwoWay[];
  readonly toDemand: ReadonlyMap<string, number>;
  readonly neighbours: ReadonlyMap<string, readonly string[]>;
  /** Flow directions by which feeds hold water: positive runs forward, 0 follows the level. */
  readonly known: Map<string, readonly number[]>;
  /** Which feeds held water last time, and the directions that gave. */
  readonly supplied: boolean[];
  directions?: readonly number[];
}

/** Buildings between which water can move at all, so each basin can rest on its own. */
interface Basin {
  readonly vessels: Vessel[];
  readonly cells: Cell[];
  readonly oneWay: Link[];
  readonly lines: Line[];
  /** What every building held when nothing moved, or undefined while water moves. */
  rest?: number[];
}

const output = ({ vessel, entity }: Cell): WaterBatch[] =>
  vessel.kind === 'pipe'
    ? vessel.share
    : vessel.kind === 'water-treatment'
      ? entity.machine!.utility!.clean
      : entity.machine!.utility!.water;

const acceptsDirty = (cell: Cell) => !needsCleanWater(cell.vessel.kind);

const eligibleVolume = (batches: readonly WaterBatch[], target: Cell): number => {
  if (acceptsDirty(target)) return waterVolume(batches);
  let volume = 0;
  for (const batch of batches) if (isCleanWater(batch.quality)) volume += batch.volume;
  return volume;
};

const overflows = ({ from, output: port }: Link): boolean => {
  const direction = from.entity.machine!.utility!.overflow;
  return !!direction && direction === fluidPortCardinal(from.entity.building!, port);
};

const sameWater = (a: readonly WaterBatch[], b: readonly WaterBatch[]) =>
  a.length === b.length &&
  a.every(
    (batch, at) =>
      batch.source === b[at].source &&
      batch.volume === b[at].volume &&
      batch.quality === b[at].quality,
  );

function distancesFrom(
  starts: Iterable<string>,
  neighbours: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
  const distance = new Map<string, number>();
  for (const id of starts) distance.set(id, 0);
  // A map visits the entries added while it is being read.
  for (const [id, steps] of distance)
    for (const next of neighbours.get(id) ?? [])
      if (!distance.has(next)) distance.set(next, steps + 1);
  return distance;
}

/** Collects the members of each group that a chain of `join` calls connects. */
class Groups {
  private readonly parents = new Map<string, string>();

  public root(id: string): string {
    let at = id;
    for (;;) {
      const parent = this.parents.get(at);
      if (parent === undefined || parent === at) break;
      const next = this.parents.get(parent) ?? parent;
      this.parents.set(at, next);
      at = next;
    }
    return at;
  }

  public join(a: string, b: string): void {
    this.parents.set(this.root(b), this.root(a));
  }
}

/**
 * Moves water between one fixed set of buildings and connections. A run of plain pipes is a
 * single vessel, so its length costs nothing, and a basin in which nothing can move rests until
 * something is added or taken. The pipes' records are out of date until `sync` or `release`.
 */
export class WaterNetwork {
  private readonly runs = new Map<string, Vessel>();
  private readonly cells = new Map<string, Cell>();
  private readonly basins: readonly Basin[];

  /** Utilities are in ID order. `wet` tells whether a lake still has water. */
  public constructor(
    utilities: readonly SimulationEntity[],
    connections: readonly FluidConnection[],
    private readonly wet: (lake: string) => boolean,
  ) {
    const enabled = new Map(utilities.filter((e) => e.machine!.enabled).map((e) => [e.id, e]));
    const active = connections.filter(({ from, to }) => enabled.has(from) && enabled.has(to));

    const isPipe = (id: string) => enabled.get(id)!.building!.buildingId === 'pipe';

    const runs = new Groups();
    const lines = new Groups();
    const basins = new Groups();
    for (const { from, to, bidirectional } of active) {
      if (isPipe(from) && isPipe(to)) runs.join(from, to);
      if (bidirectional) lines.join(from, to);
      basins.join(from, to);
    }

    const vessels = new Map<string, Vessel & { entities: SimulationEntity[] }>();
    for (const entity of enabled.values()) {
      const root = runs.root(entity.id);
      const vessel = vessels.get(root);
      if (vessel) vessel.entities.push(entity);
      else
        vessels.set(root, {
          kind: entity.building!.buildingId,
          entities: [entity],
          cells: [],
          share: [],
          outdated: false,
        });
    }
    for (const vessel of vessels.values()) this.level(vessel);

    const cell = (id: string): Cell => {
      let found = this.cells.get(id);
      if (!found) {
        const vessel = vessels.get(runs.root(id))!;
        found = {
          vessel,
          entity: enabled.get(id)!,
          available: [],
          arrivals: [],
          space: 0,
          budget: 0,
          inflow: 0,
          outflow: 0,
          offers: 0,
          proposed: 0,
          fraction: 0,
        };
        this.cells.set(id, found);
        vessel.cells.push(found);
      }
      return found;
    };

    const link = (edge: FluidConnection): Link => ({
      from: cell(edge.from),
      to: cell(edge.to),
      output: edge.output,
      limit: Infinity,
      amount: 0,
    });

    const found = new Map<string, Basin>();

    const basinOf = (id: string): Basin => {
      const root = basins.root(id);
      let basin = found.get(root);
      if (!basin) found.set(root, (basin = { vessels: [], cells: [], oneWay: [], lines: [] }));
      return basin;
    };

    interface Draft extends Line {
      feeds: { source: Cell; into: SimulationEntity }[];
      twoWay: TwoWay[];
      demands: Set<string>;
      neighbours: Map<string, string[]>;
      toDemand: Map<string, number>;
    }

    const drafts = new Map<string, Draft>();

    const draft = (id: string): Draft => {
      const root = lines.root(id);
      let line = drafts.get(root);
      if (!line) {
        line = {
          feeds: [],
          twoWay: [],
          demands: new Set(),
          neighbours: new Map(),
          toDemand: new Map(),
          known: new Map(),
          supplied: [],
        };
        drafts.set(root, line);
      }
      return line;
    };

    for (const edge of active) {
      if (!edge.bidirectional) {
        const direct = link(edge);
        basinOf(edge.from).oneWay.push(direct);
        draft(edge.to).feeds.push({ source: direct.from, into: direct.to.entity });
        draft(edge.from).demands.add(edge.from);
        continue;
      }
      const line = draft(edge.from);
      for (const [id, next] of [
        [edge.from, edge.to],
        [edge.to, edge.from],
      ]) {
        const joined = line.neighbours.get(id);
        if (joined) joined.push(next);
        else line.neighbours.set(id, [next]);
      }
      if (isPipe(edge.from) && isPipe(edge.to)) continue;
      line.twoWay.push({
        forward: link(edge),
        backward: link({ ...edge, from: edge.to, output: edge.input, to: edge.from }),
      });
    }
    for (const line of drafts.values()) {
      if (!line.twoWay.length) continue;
      line.toDemand = distancesFrom(line.demands, line.neighbours);
      basinOf(line.twoWay[0].forward.from.entity.id).lines.push(line);
    }
    for (const vessel of vessels.values()) {
      if (!vessel.cells.length) continue;
      const basin = basinOf(vessel.entities[0].id);
      basin.vessels.push(vessel);
      basin.cells.push(...vessel.cells);
    }
    this.basins = [...found.values()].filter(({ cells: { length } }) => length);
  }

  /** Join a run's records into one share. Runs that are already level keep theirs exactly. */
  private level(vessel: Vessel): void {
    if (vessel.kind !== 'pipe') return;
    const { entities } = vessel;
    for (const { id } of entities) this.runs.set(id, vessel);
    const first = entities[0].machine!.utility!.water;
    if (entities.every((e) => sameWater(first, e.machine!.utility!.water))) {
      vessel.share = first.map((batch) => ({ ...batch }));
      return;
    }
    const pool: WaterBatch[] = [];
    for (const entity of entities) addWater(pool, entity.machine!.utility!.water);
    this.divide(vessel, pool);
  }

  private divide(vessel: Vessel, pool: WaterBatch[]): void {
    for (const batch of pool) batch.volume /= vessel.entities.length;
    dropEmpty(pool);
    vessel.share = pool;
    vessel.outdated = true;
  }

  /** Bring one pipe's record up to date before it is read. */
  public sync(id: string): void {
    const run = this.runs.get(id);
    if (run?.outdated) this.write(run);
  }

  /** Bring every pipe's record up to date. */
  public release(): void {
    for (const run of new Set(this.runs.values())) if (run.outdated) this.write(run);
  }

  private write(run: Vessel): void {
    for (const entity of run.entities)
      entity.machine!.utility!.water = run.share.map((batch) => ({ ...batch }));
    run.outdated = false;
  }

  /** Litres that entered and left one building in the last tick. Every pipe of a run carries it all. */
  public moved(id: string): WaterFlow {
    const cell = this.cells.get(id);
    const flow = { in: 0, out: 0 };
    for (const { inflow, outflow } of this.runs.get(id)?.cells ?? (cell ? [cell] : [])) {
      flow.in += inflow;
      flow.out += outflow;
    }
    return flow;
  }

  /** Move one tick of water. No litre crosses two connections in the same tick. */
  public flow(delta: number): void {
    for (const basin of this.basins) if (!this.resting(basin)) this.flowBasin(basin, delta);
  }

  /** What can change in a basin between two flows, in a fixed order. */
  private *contents({ vessels }: Basin): Generator<number> {
    for (const { kind, entities } of vessels) {
      if (kind === 'pipe') continue;
      const { water, clean, source, overflow } = entities[0].machine!.utility!;
      yield waterVolume(water);
      yield waterVolume(clean);
      if (kind === 'water-pump') yield Number(source !== null && this.wet(source));
      if (kind === 'pipe-junction') yield overflow === null ? -1 : DIRECTIONS.indexOf(overflow);
    }
  }

  private resting(basin: Basin): boolean {
    if (!basin.rest) return false;
    let at = 0;
    for (const value of this.contents(basin))
      if (basin.rest[at++] !== value) {
        basin.rest = undefined;
        return false;
      }
    return true;
  }

  private flowBasin(basin: Basin, delta: number): void {
    for (const cell of basin.cells) {
      const batches = output(cell);
      const volume = waterVolume(batches);
      cell.available =
        cell.vessel.kind === 'pipe' ? batches.map((batch) => ({ ...batch })) : batches;
      if (cell.arrivals.length) cell.arrivals = [];
      cell.inflow = cell.outflow = 0;
      cell.budget = Math.min(volume, settings.pipeRate * delta);
      cell.space =
        cell.vessel.kind === 'pipe'
          ? Math.max(0, waterCapacity(cell.entity) - volume)
          : waterSpace(cell.entity);
    }
    const links = this.links(basin);
    const ordinary = links.some(overflows) ? links.filter((link) => !overflows(link)) : links;
    let moved = this.allocate(ordinary);
    if (ordinary.length < links.length) {
      const spare = links.filter(
        (link) =>
          overflows(link) &&
          !ordinary.some(
            (other) =>
              other.from === link.from &&
              this.reachesSpace(other.to, link.from.available, ordinary),
          ),
      );
      moved = this.allocate(spare) || moved;
    }
    if (moved) this.commit(basin);
    else basin.rest = [...this.contents(basin)];
  }

  /** The directions that water may take this tick. */
  private links(basin: Basin): Link[] {
    const links = [...basin.oneWay];
    for (const link of links) link.limit = Infinity;
    for (const line of basin.lines) {
      const directions = this.directions(line);
      line.twoWay.forEach(({ forward, backward }, at) => {
        let direction = directions[at];
        let limit = Infinity;
        if (direction === 0) {
          const from = waterCapacity(forward.from.entity);
          const to = waterCapacity(forward.to.entity);
          direction =
            waterVolume(forward.from.available) / from - waterVolume(forward.to.available) / to;
          limit = Math.abs(direction) / (1 / from + 1 / to);
          if (limit <= epsilon) return;
        }
        const link = direction > 0 ? forward : backward;
        link.limit = limit;
        links.push(link);
      });
    }
    return links;
  }

  /** A supplied line flows away from its feed. Stored water can instead run toward a consumer. */
  private directions(line: Line): readonly number[] {
    const { feeds, supplied } = line;
    for (let at = 0; at < feeds.length; at++) {
      const holdsWater = this.supplies(feeds[at].source);
      if (supplied[at] === holdsWater) continue;
      supplied[at] = holdsWater;
      line.directions = undefined;
    }
    if (line.directions) return line.directions;
    const key = supplied.map(Number).join('');
    let directions = line.known.get(key);
    if (!directions) {
      const fromSupply = distancesFrom(
        feeds.filter((_, at) => supplied[at]).map(({ into }) => into.id),
        line.neighbours,
      );
      directions = line.twoWay.map(({ forward: { from, to } }) => {
        const [a, b] = [from.entity.id, to.entity.id];
        return (
          (fromSupply.get(b) ?? 0) - (fromSupply.get(a) ?? 0) ||
          (line.toDemand.get(a) ?? 0) - (line.toDemand.get(b) ?? 0)
        );
      });
      if (line.known.size >= 16) line.known.clear();
      line.known.set(key, directions);
    }
    line.directions = directions;
    return directions;
  }

  private supplies(source: Cell): boolean {
    if (waterVolume(source.available) > epsilon) return true;
    const lake = source.entity.machine!.utility!.source;
    return source.vessel.kind === 'water-pump' && lake !== null && this.wet(lake);
  }

  /** Share each building's water among its links. Returns whether anything moved. */
  private allocate(links: readonly Link[]): boolean {
    let any = false;
    let candidates = links;
    // Repeat after capacity clipping so unused shares reach other eligible links.
    for (;;) {
      for (const { from, to } of candidates) {
        from.offers = 0;
        to.proposed = 0;
      }
      // A link that cannot carry water now never can later in the same tick.
      const offers: Link[] = [];
      for (const link of candidates) {
        const { from, to } = link;
        if (from.budget <= 0 || to.space <= epsilon) continue;
        link.amount = Math.min(eligibleVolume(from.available, to), link.limit);
        if (link.amount <= 0) continue;
        from.offers++;
        offers.push(link);
      }
      if (!offers.length) return any;
      for (const link of offers) {
        link.amount = Math.min(link.amount, link.from.budget) / link.from.offers;
        link.to.proposed += link.amount;
      }
      for (const { to } of offers) to.fraction = Math.min(1, to.space / to.proposed);
      let moved = 0;
      for (const link of offers) {
        const volume = this.send(link, link.amount * link.to.fraction);
        link.from.budget = Math.max(0, link.from.budget - volume);
        link.limit = Math.max(0, link.limit - volume);
        link.to.space = Math.max(0, link.to.space - volume);
        moved += volume;
      }
      any ||= moved > 0;
      if (moved <= epsilon) return any;
      candidates = offers;
    }
  }

  /** Withdraw proportionally from every eligible batch. */
  private send({ from, to }: Link, amount: number): number {
    const volume = eligibleVolume(from.available, to);
    if (volume <= 0 || amount <= 0) return 0;
    const fraction = Math.min(1, amount / volume);
    let sent = 0;
    for (const batch of from.available) {
      if (!acceptsDirty(to) && !isCleanWater(batch.quality)) continue;
      const share = batch.volume * fraction;
      pourWater(to.arrivals, batch.source, batch.quality, share);
      batch.volume *= 1 - fraction;
      sent += share;
    }
    from.outflow += sent;
    to.inflow += sent;
    return sent;
  }

  /** Whether an ordinary route still has room for some of this water, directly or further on. */
  private reachesSpace(
    start: Cell,
    batches: readonly WaterBatch[],
    ordinary: readonly Link[],
  ): boolean {
    const exits = new Map<Vessel, Link[]>();
    for (const link of ordinary) {
      const known = exits.get(link.from.vessel);
      if (known) known.push(link);
      else exits.set(link.from.vessel, [link]);
    }
    // A converging route may reach the same vessel before or after treatment.
    const visited = { clean: new Set<Vessel>(), dirty: new Set<Vessel>() };

    const visit = (cell: Cell, clean: boolean, dirty: boolean): boolean => {
      const { vessel } = cell;
      dirty &&= acceptsDirty(cell);
      if (!clean && !dirty) return false;
      const seen = clean ? visited.clean : visited.dirty;
      if (seen.has(vessel)) return false;
      seen.add(vessel);
      if (vessel.cells.some(({ space }) => space > epsilon)) return true;
      if (
        vessel.entities.length > vessel.cells.length &&
        waterCapacity(cell.entity) - waterVolume(vessel.share) > epsilon
      )
        return true;
      const treated = vessel.kind === 'water-treatment';
      return (exits.get(vessel) ?? []).some(({ to }) =>
        visit(to, clean || treated, dirty && !treated),
      );
    };

    const holds = (wanted: boolean) =>
      batches.some(({ volume, quality }) => volume > 0 && isCleanWater(quality) === wanted);

    return visit(start, holds(true), holds(false));
  }

  private commit({ vessels }: Basin): void {
    for (const vessel of vessels) {
      const { cells, kind, entities } = vessel;
      if (kind === 'pipe') {
        if (!cells.some((cell) => cell.outflow || cell.arrivals.length)) continue;
        const others = entities.length - cells.length;
        const pool: WaterBatch[] = [];
        for (const { source, quality, volume } of vessel.share)
          pourWater(pool, source, quality, volume * others);
        for (const cell of cells) {
          addWater(pool, cell.available);
          addWater(pool, cell.arrivals);
        }
        this.divide(vessel, pool);
        continue;
      }
      const [cell] = cells;
      if (cell.outflow) dropEmpty(cell.available);
      if (cell.arrivals.length) addWater(entities[0].machine!.utility!.water, cell.arrivals);
    }
  }
}
