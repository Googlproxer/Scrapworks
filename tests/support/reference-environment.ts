/** Test-only oracle: the water and restoration rules that shipped before pipe runs shared one
 * vessel (9bb1141). It stays until the engine work in docs/plans/large-factory-engine.md is
 * complete, and is never a production backend. */
import type {
  EnvironmentResources,
  EnvironmentSummary,
  FluidConnection,
  FluidCommand,
  WaterBatch,
} from '@contracts/environment';
import type { BuildingView, CommandResult, WorldDefinition, WorldPosition } from '@contracts/world';
import type { SimulationEntity } from '@simulation/opening-context';
import type { FactoryContext } from '@simulation/factory';
import {
  ENVIRONMENT_SETTINGS as settings,
  energyRules,
  fluidPortCardinal,
  GREENHOUSES,
  isGreenhouse,
  UTILITIES,
  isUtilityKind,
} from '@content/environment';
import type { MaterialPort } from '@contracts/transport';
import {
  authoredCellAt,
  buildingDistance,
  landscapeShoreline,
  shorelineCell,
} from '@simulation/construction';
import { OPENING_SETTINGS } from '@content/opening';
import {
  addWater,
  lakeSources,
  takeWater,
  waterCapacity,
  waterQuality,
  waterSpace,
  waterVolume,
} from '@simulation/water';
import { advanceWeather, newWeather } from '@simulation/weather';
import { restoreCells } from '@simulation/restoration';
import { newEnvironment } from '@simulation/environment';
import { withGarden } from '@simulation/gardens';
import { LandscapeHealth } from '@simulation/landscape-health';
import { automaticFluidRoutes, fluidPairKey, fluidRouteKey } from '@simulation/fluid-topology';

const epsilon = 1e-8;

type FlowRoute = FluidConnection & { limit?: number; equalized?: true };

const byId = (a: SimulationEntity, b: SimulationEntity) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const emitsWhileSmelting = ({ building, machine }: SimulationEntity) =>
  building?.buildingId === 'smelter' ||
  building?.buildingId === 'coal-smelter' ||
  machine?.emissions !== undefined;

export class ReferenceEnvironment {
  /** Both are in ID order and kept until buildings change. */
  private utilities?: readonly SimulationEntity[];
  private smelters?: readonly SimulationEntity[];
  private readonly landscape?: LandscapeHealth;
  private epoch?: Generator<void, void>;
  private pollution: WorldPosition[] = [];
  private mixed = false;
  public readonly bypassed = new Map<string, number>();
  private readonly shoreSources = new WeakMap<BuildingView, string | null>();
  private treatmentLimit = 0;
  public renewableAvailable = 0;
  public renewableUsed = 0;
  public coalUsed = 0;
  public batteryRate = 0;
  public forecastRenewable = 0;
  public pollutionRate = 0;
  public restorationRate = 0;

  public constructor(private readonly context: FactoryContext) {
    context.resources.environment ??= newEnvironment(context.definition);
    if (this.state.landscapeHealth) {
      // Earlier Basin saves have only a one-second clock. Join at its next ten-second boundary.
      this.state.nextRecovery ??=
        Math.ceil(this.state.nextUpdate / settings.recoveryTicks) * settings.recoveryTicks;
      this.landscape = new LandscapeHealth(
        context.definition,
        this.state.landscapeHealth,
        this.state.sources,
        (this.state.suppressedLand ??= {}),
        energyRules(context.catalogue).pollutionRadius,
      );
      const previous = this.state.epoch;
      if (previous) {
        const epochTick = this.state.nextUpdate - settings.cadenceTicks;
        const windowStart = this.state.nextRecovery - settings.recoveryTicks;
        // A legacy epoch at the boundary still applies its industrial work.
        // Its emissions belong to the window that ended at that boundary.
        this.epoch = this.landscape.plan(
          previous.work,
          previous.returns,
          previous.recovery,
          epochTick > windowStart,
        );
        for (let i = 0; i < previous.visits; i++)
          if (this.epoch.next().done) throw new Error('Invalid environmental epoch position');
      }
    }
  }

  public get state(): EnvironmentResources {
    return this.context.resources.environment!;
  }

  /** Buildings were added or removed since the last step. */
  public invalidate(): void {
    this.utilities = undefined;
    this.smelters = undefined;
  }

  private list(): readonly SimulationEntity[] {
    return (this.utilities ??= [...this.context.machines]
      .filter((e) => e.machine?.utility && e.building)
      .sort(byId));
  }

  public refreshTopology(): void {
    this.invalidate();
    const current = this.state.connections;
    const automatic = this.state.automaticConnections;
    const retained = new Map(
      current.map((edge) => [automatic ? fluidRouteKey(edge) : fluidPairKey(edge), edge.id]),
    );
    this.state.connections = automaticFluidRoutes(this.list().map((e) => e.building!)).map(
      (route) => {
        const key = automatic ? fluidRouteKey(route) : fluidPairKey(route);
        const id = retained.get(key) ?? this.context.allocateId('fluid');
        retained.delete(key);
        return { ...route, id };
      },
    );
    this.state.automaticConnections = true;
  }

  public sourceFor(entity: SimulationEntity): string | null {
    const building = entity.building!;
    const { definition } = this.context;
    if (definition.landscape) {
      const previous = this.shoreSources.get(building);
      if (previous !== undefined) return previous;
      const source = landscapeShoreline(definition, building)?.id ?? null;
      this.shoreSources.set(building, source);
      return source;
    }
    const index = shorelineCell(definition, building);
    return index === null
      ? null
      : (this.state.sources.find((s) => s.cells.includes(index))?.id ?? null);
  }

  private near(entity: SimulationEntity): boolean {
    return (
      !!entity.building &&
      buildingDistance(
        this.context.definition,
        this.context.player.transform!.position,
        entity.building,
      ) <=
        OPENING_SETTINGS.reach + 1e-9
    );
  }

  public command(command: FluidCommand): CommandResult {
    const result = (reason: CommandResult['reason'] = null): CommandResult => ({
      accepted: reason === null,
      reason,
    });

    if (this.context.player.opening!.handcraft) return result('busy');
    if (!this.context.resources.research['water-treatment']?.unlocked) return result('locked');
    const entity = this.context.get(command.target);
    if (
      !entity?.machine?.utility ||
      entity.building?.buildingId !== 'pipe-junction' ||
      !this.near(entity)
    )
      return result('out-of-reach');
    entity.machine.utility.overflow = command.direction;
    this.context.mark(entity, true);
    return result();
  }

  private output(entity: SimulationEntity): WaterBatch[] {
    return entity.building!.buildingId === 'water-treatment'
      ? entity.machine!.utility!.clean
      : entity.machine!.utility!.water;
  }

  private eligibleWater(batches: readonly WaterBatch[], target: SimulationEntity): WaterBatch[] {
    return batches.filter(
      (b) => !isGreenhouse(target.building!.buildingId) || b.quality >= 100 - epsilon,
    );
  }

  private overflow(entity: SimulationEntity, port: MaterialPort): boolean {
    const direction = entity.machine!.utility!.overflow;
    if (!direction) return false;
    return direction === fluidPortCardinal(entity.building!, port);
  }

  private reachableSpace(
    id: string,
    batches: readonly WaterBatch[],
    ordinary: readonly FlowRoute[],
    visited = new Set<string>(),
    reserved = new Map<string, number>(),
  ): boolean {
    const entity = this.context.get(id);
    if (!entity?.machine?.utility || !entity.machine.enabled) return false;
    const eligible = this.eligibleWater(batches, entity);
    if (!eligible.some((b) => b.volume > 0)) return false;
    // A converging route may reach the same buffer before or after treatment.
    const key = JSON.stringify([
      id,
      eligible.some((b) => b.volume > 0 && b.quality >= 100 - epsilon),
    ]);
    if (visited.has(key)) return false;
    visited.add(key);
    if (waterSpace(entity) - (reserved.get(id) ?? 0) > epsilon) return true;
    const downstream =
      entity.building!.buildingId === 'water-treatment'
        ? eligible.map((b) => ({ ...b, quality: 100 }))
        : eligible;
    return ordinary.some(
      (e) => e.from === id && this.reachableSpace(e.to, downstream, ordinary, visited, reserved),
    );
  }

  private flowRoutes(byId: ReadonlyMap<string, SimulationEntity>): FlowRoute[] {
    const active = this.state.connections.filter(
      ({ from, to }) => byId.get(from)?.machine!.enabled && byId.get(to)?.machine!.enabled,
    );
    const fixed = active.filter((edge) => !edge.bidirectional);
    const neighbours = new Map<string, string[]>();
    for (const edge of active) {
      if (!edge.bidirectional) continue;
      for (const [id, next] of [
        [edge.from, edge.to],
        [edge.to, edge.from],
      ]) {
        const connected = neighbours.get(id) ?? [];
        connected.push(next);
        neighbours.set(id, connected);
      }
    }

    const distanceFrom = (starts: string[]): Map<string, number> => {
      const queue = [...new Set(starts)];
      const distance = new Map(queue.map((id) => [id, 0]));
      for (const id of queue) {
        for (const next of neighbours.get(id) ?? []) {
          if (distance.has(next)) continue;
          distance.set(next, distance.get(id)! + 1);
          queue.push(next);
        }
      }
      return distance;
    };

    const fromSupply = distanceFrom(
      fixed
        .filter((edge) => {
          const source = byId.get(edge.from)!;
          if (waterVolume(this.output(source)) > epsilon) return true;
          const utility = source.machine!.utility!;
          return (
            source.building!.buildingId === 'water-pump' &&
            this.state.sources.some((lake) => lake.id === utility.source && lake.volume > epsilon)
          );
        })
        .map((edge) => edge.to),
    );
    const toDemand = distanceFrom(fixed.map((edge) => edge.from));
    const routes: FlowRoute[] = [...fixed];
    for (const edge of active) {
      if (!edge.bidirectional) continue;
      const from = byId.get(edge.from)!;
      const to = byId.get(edge.to)!;
      // Contiguous ordinary pipes already share a single water level.
      if (from.building!.buildingId === 'pipe' && to.building!.buildingId === 'pipe') {
        routes.push(
          { ...edge, equalized: true },
          {
            id: edge.id,
            from: edge.to,
            output: edge.input,
            to: edge.from,
            input: edge.output,
            equalized: true,
          },
        );
        continue;
      }
      // A supplied line flows away from its feed. Stored water can instead run toward a consumer.
      let direction =
        (fromSupply.get(to.id) ?? 0) - (fromSupply.get(from.id) ?? 0) ||
        (toDemand.get(from.id) ?? 0) - (toDemand.get(to.id) ?? 0);
      let limit: number | undefined;
      if (direction === 0) {
        const fromCapacity = waterCapacity(from);
        const toCapacity = waterCapacity(to);
        direction =
          waterVolume(this.output(from)) / fromCapacity - waterVolume(this.output(to)) / toCapacity;
        limit = Math.abs(direction) / (1 / fromCapacity + 1 / toCapacity);
        if (limit <= epsilon) continue;
      }
      routes.push(
        direction > 0
          ? { ...edge, limit }
          : {
              id: edge.id,
              from: edge.to,
              output: edge.input,
              to: edge.from,
              input: edge.output,
              limit,
            },
      );
    }
    return routes;
  }

  /** Contiguous plain pipe segments share level, with source fractions and quality intact. */
  private equalize(): void {
    const pipes = new Map(
      this.list()
        .filter((e) => e.building!.buildingId === 'pipe' && e.machine!.enabled)
        .map((e) => [e.id, e]),
    );
    // Index neighbours once, in connection order, so group order stays deterministic.
    const neighbours = new Map<string, SimulationEntity[]>();
    for (const { from, to } of this.state.connections)
      for (const [id, other] of [
        [from, to],
        [to, from],
      ]) {
        const next = pipes.get(other);
        if (!next || !pipes.has(id)) continue;
        const list = neighbours.get(id);
        if (list) list.push(next);
        else neighbours.set(id, [next]);
      }
    const seen = new Set<string>();
    for (const start of pipes.values()) {
      if (seen.has(start.id)) continue;
      const group = [start];
      seen.add(start.id);
      for (const current of group)
        for (const next of neighbours.get(current.id) ?? []) {
          if (seen.has(next.id)) continue;
          seen.add(next.id);
          group.push(next);
        }
      if (group.length < 2) continue;
      const pool: WaterBatch[] = [];
      for (const entity of group) {
        addWater(pool, entity.machine!.utility!.water);
        entity.machine!.utility!.water = [];
      }
      const each = waterVolume(pool) / group.length;
      for (let at = 0; at < group.length; at++)
        group[at].machine!.utility!.water = takeWater(
          pool,
          at === group.length - 1 ? waterVolume(pool) : each,
        );
    }
  }

  private flow(delta: number): void {
    this.equalize();
    const entities = this.list(),
      byId = new Map(entities.map((e) => [e.id, e])),
      available = new Map(entities.map((e) => [e.id, this.output(e).map((b) => ({ ...b }))])),
      spaces = new Map(entities.map((e) => [e.id, waterSpace(e)])),
      budgets = new Map(
        entities.map((e) => [
          e.id,
          Math.min(waterVolume(this.output(e)), settings.pipeRate * delta),
        ]),
      ),
      arrivals = new Map<string, WaterBatch[]>();
    const links = this.flowRoutes(byId);
    const limits = new Map(links.map((edge) => [edge.id, edge.limit ?? Infinity]));

    const allocate = (edges: readonly FlowRoute[]): void => {
      // Repeat after capacity clipping so unused shares reach other eligible ordinary routes.
      for (;;) {
        const counts = new Map<string, number>();
        const routes = edges.flatMap((edge) => {
          const from = byId.get(edge.from),
            to = byId.get(edge.to);
          if (
            edge.equalized ||
            !from?.machine!.enabled ||
            !to?.machine!.enabled ||
            budgets.get(from.id)! <= 0 ||
            spaces.get(to.id)! <= epsilon
          )
            return [];
          const eligible = this.eligibleWater(available.get(from.id)!, to),
            volume = Math.min(waterVolume(eligible), limits.get(edge.id)!);
          if (volume <= 0) return [];
          counts.set(from.id, (counts.get(from.id) ?? 0) + 1);
          return [{ edge, from, to, eligible, volume }];
        });
        const proposed = new Map<string, number>();
        const offers = routes.map((route) => {
          const amount =
            Math.min(route.volume, budgets.get(route.from.id)!) / counts.get(route.from.id)!;
          proposed.set(route.to.id, (proposed.get(route.to.id) ?? 0) + amount);
          return { ...route, amount };
        });
        const fractions = new Map(
          [...proposed].map(([id, amount]) => [id, Math.min(1, spaces.get(id)! / amount)]),
        );
        let moved = 0;
        for (const offer of offers) {
          const batches = takeWater(offer.eligible, offer.amount * fractions.get(offer.to.id)!),
            volume = waterVolume(batches);
          budgets.set(offer.from.id, Math.max(0, budgets.get(offer.from.id)! - volume));
          limits.set(offer.edge.id, Math.max(0, limits.get(offer.edge.id)! - volume));
          spaces.set(offer.to.id, Math.max(0, spaces.get(offer.to.id)! - volume));
          const incoming = arrivals.get(offer.to.id) ?? [];
          addWater(incoming, batches);
          arrivals.set(offer.to.id, incoming);
          moved += volume;
        }
        if (moved <= epsilon) break;
      }
    };

    const normal = links.filter((edge) => {
      const from = byId.get(edge.from);
      return from && !this.overflow(from, edge.output);
    });
    allocate(normal);
    const reserved = new Map(entities.map((e) => [e.id, waterSpace(e) - spaces.get(e.id)!]));
    const overflow = links.filter((edge) => {
      const from = byId.get(edge.from);
      return (
        from &&
        this.overflow(from, edge.output) &&
        !normal.some(
          (e) =>
            e.from === from.id &&
            this.reachableSpace(e.to, available.get(from.id)!, normal, new Set(), reserved),
        )
      );
    });
    allocate(overflow);

    // Commit only phase-start withdrawals before adding arrivals; no new litre crosses two edges.
    for (const entity of entities) {
      const remaining = available.get(entity.id)!.filter((b) => b.volume > 0);
      if (entity.building!.buildingId === 'water-treatment')
        entity.machine!.utility!.clean = remaining;
      else entity.machine!.utility!.water = remaining;
    }
    for (const [id, batches] of arrivals) addWater(byId.get(id)!.machine!.utility!.water, batches);
    this.equalize();
  }

  /** Smelters and other non-utility machines that polluted since the last update, by ID. */
  private emitters(): SimulationEntity[] {
    this.smelters ??= [...this.context.machines]
      .filter((e) => e.machine && !e.machine.utility && emitsWhileSmelting(e))
      .sort(byId);
    return this.smelters.filter((e) => (e.machine!.emissions ?? 0) > epsilon);
  }

  private emission(entity: SimulationEntity) {
    return {
      id: entity.id,
      position: { ...entity.building!.position },
      kind: entity.building!.buildingId,
      positive: 0,
      negative: entity.machine!.emissions! * 4,
    };
  }

  public begin(delta: number): void {
    if (this.landscape)
      this.pollution = [
        ...this.list().flatMap((entity) =>
          entity.machine!.utility!.negative > epsilon ? [entity.building!.position] : [],
        ),
        ...this.emitters().map((entity) => entity.building!.position),
      ];
    if (!this.mixed) {
      for (const entity of this.list()) {
        const data = entity.machine!.utility!,
          water: WaterBatch[] = [],
          clean: WaterBatch[] = [];
        addWater(water, data.water);
        addWater(clean, data.clean);
        data.water = water;
        data.clean = clean;
      }
      this.mixed = true;
    }
    this.bypassed.clear();
    this.treatmentLimit = settings.treatmentRate * delta;
    this.restorationRate = 0;
    const tick = this.context.resources.tick;
    advanceWeather(this.state.weather, tick);
    for (const source of this.state.sources) {
      const outstanding = source.extracted - source.consumed - source.returned;
      const refill = Math.min(
        Math.max(
          0,
          source.cells.length * settings.sourceLitresPerCell - source.volume - outstanding,
        ),
        source.cells.length *
          (this.state.weather.kind === 'rain'
            ? settings.rainRefillPerCell
            : settings.refillPerCell) *
          delta,
      );
      source.volume += refill;
      source.refilled += refill;
    }
    for (const entity of this.list())
      if (
        entity.building!.buildingId === 'water-pump' ||
        entity.building!.buildingId === 'water-return'
      )
        entity.machine!.utility!.source = this.sourceFor(entity);
    this.flow(delta);
    for (const entity of this.list()) {
      if (!entity.machine!.enabled) continue;
      const data = entity.machine!.utility!,
        kind = entity.building!.buildingId;
      if (kind === 'water-return')
        this.returnWater(
          data.water,
          Math.min(settings.returnRate * delta, waterVolume(data.water)),
          true,
          data.source,
        );
      if (kind === 'water-treatment') {
        const clean = data.water.filter((b) => b.quality >= 100 - epsilon);
        const amount = Math.min(waterVolume(clean), this.treatmentLimit);
        this.bypassed.set(entity.id, amount);
        // A clean batch bypasses treatment with no electricity/work charge.
        const fraction = waterVolume(clean) ? amount / waterVolume(clean) : 0;
        for (const batch of clean) {
          addWater(data.clean, [{ ...batch, volume: batch.volume * fraction }]);
          batch.volume *= 1 - fraction;
        }
        data.water = data.water.filter((b) => b.volume > 0);
      }
    }
  }

  public demand(entity: SimulationEntity): number {
    const kind = entity.building!.buildingId,
      data = entity.machine!.utility!;
    if (!isUtilityKind(kind) || !entity.machine!.enabled) return 0;
    if (
      this.landscape &&
      (isGreenhouse(kind) || kind === 'air-scrubber') &&
      !this.landscape.hasRoom(entity.id, entity.building!.position, kind, () => this.pollution)
    )
      return 0;
    if (kind === 'water-pump')
      return data.source &&
        this.state.sources.find((s) => s.id === data.source)!.volume > epsilon &&
        waterSpace(entity) > epsilon
        ? UTILITIES[kind].watts
        : 0;
    if (kind === 'water-treatment')
      return data.water.some((b) => b.quality < 100 - epsilon) &&
        (this.bypassed.get(entity.id) ?? 0) < this.treatmentLimit - epsilon
        ? UTILITIES[kind].watts *
            (1 - waterQuality(data.water.filter((b) => b.quality < 100 - epsilon)) / 100)
        : 0;
    if (isGreenhouse(kind))
      return data.water.some((b) => b.quality >= 100 - epsilon) ? UTILITIES[kind].watts : 0;
    return kind === 'air-scrubber' ? UTILITIES[kind].watts : 0;
  }

  /** Returns actual joules of work, including supply-limited final fractions. */
  public work(entity: SimulationEntity, seconds: number): number {
    const kind = entity.building!.buildingId,
      data = entity.machine!.utility!;
    if (!isUtilityKind(kind) || seconds <= 0) return 0;
    const previousInfluence = data.positive;
    if (kind === 'water-pump') {
      const source = this.state.sources.find((s) => s.id === data.source)!;
      const volume = Math.min(settings.pumpRate * seconds, source.volume, waterSpace(entity));
      const quality = this.quality(source);
      addWater(data.water, [{ source: source.id, volume, quality }]);
      source.volume -= volume;
      source.extracted += volume;
      seconds = volume / settings.pumpRate;
    } else if (kind === 'water-treatment') {
      const raw = data.water.filter((b) => b.quality < 100 - epsilon);
      const costFraction = 1 - waterQuality(raw) / 100;
      // Free bypass consumes throughput; allocated power limits only dirty treatment.
      const amount = Math.min(
        waterVolume(raw),
        settings.treatmentRate * seconds,
        Math.max(0, this.treatmentLimit - (this.bypassed.get(entity.id) ?? 0)),
      );
      const fraction = waterVolume(raw) ? amount / waterVolume(raw) : 0;
      for (const batch of raw) {
        addWater(data.clean, [{ ...batch, quality: 100, volume: batch.volume * fraction }]);
        batch.volume *= 1 - fraction;
      }
      data.water = data.water.filter((b) => b.volume > 0);
      seconds = (amount / settings.treatmentRate) * costFraction;
    } else if (isGreenhouse(kind)) {
      const { influence, water } = GREENHOUSES[kind];
      const clean = data.water.filter((b) => b.quality >= 100 - epsilon);
      seconds = Math.min(seconds, waterVolume(clean) / water);
      const amount = seconds * water,
        total = waterVolume(clean);
      for (const batch of clean) {
        const used = (amount * batch.volume) / total;
        batch.volume -= used;
        this.state.sources.find((s) => s.id === batch.source)!.consumed += used;
      }
      data.water = data.water.filter((b) => b.volume > 0);
      data.positive += influence * seconds;
    } else if (kind === 'air-scrubber') data.positive += settings.scrubberInfluence * seconds;
    this.restorationRate +=
      (data.positive - previousInfluence) / this.context.resources.stepSeconds;
    return seconds * UTILITIES[kind].watts;
  }

  public returnWater(
    batches: WaterBatch[],
    amount = waterVolume(batches),
    improve = false,
    targetId: string | null = null,
  ): void {
    const target = targetId ? this.state.sources.find((s) => s.id === targetId) : undefined;
    if (target) {
      const external = waterVolume(batches.filter((b) => b.source !== target.id)),
        total = waterVolume(batches);
      const room = Math.max(
        0,
        target.cells.length * settings.sourceLitresPerCell -
          target.volume -
          (target.extracted - target.consumed - target.returned),
      );
      if (external > epsilon) amount = Math.min(amount, (room * total) / external);
    }
    for (const batch of takeWater(batches, amount)) {
      const source = this.state.sources.find((s) => s.id === batch.source)!;
      const receiving = target ?? source;
      if (improve) {
        const work =
          batch.volume *
          settings.returnInfluence *
          Math.max(0, (batch.quality - this.quality(receiving)) / 100);
        if (this.state.returnedWork) {
          if (work > 0) {
            const before = Object.hasOwn(this.state.returnedWork, receiving.id)
              ? this.state.returnedWork[receiving.id]
              : 0;
            this.state.returnedWork[receiving.id] = before + work * 4;
          }
        } else {
          for (const cell of receiving.cells)
            this.state.health[cell] = Math.min(
              100,
              this.state.health[cell] + work / receiving.cells.length,
            );
        }
      }
      receiving.volume += batch.volume;
      source.returned += batch.volume;
      if (receiving !== source) {
        source.transferredOut += batch.volume;
        receiving.transferredIn += batch.volume;
      }
    }
  }

  private quality(source: EnvironmentResources['sources'][number]): number {
    return (
      this.landscape?.quality(source.id) ??
      source.cells.reduce((n, i) => n + this.state.health[i], 0) / source.cells.length
    );
  }

  private influence(entity: SimulationEntity) {
    return {
      id: entity.id,
      position: { ...entity.building!.position },
      kind: entity.building!.buildingId,
      positive: entity.machine!.utility!.positive * 4,
      negative: entity.machine!.utility!.negative * 4,
    };
  }

  /** Average land health around a position; legacy grids average whole cells by centre. */
  public landHealthAround(position: WorldPosition, radius: number): number {
    if (this.landscape) return this.landscape.landHealthAround(position, radius);
    const { grid } = this.context.definition;
    let total = 0,
      count = 0;
    this.state.health.forEach((health, index) => {
      const x = grid.origin.x + ((index % grid.columns) + 0.5) * grid.metresPerCell;
      const z = grid.origin.z + (Math.floor(index / grid.columns) + 0.5) * grid.metresPerCell;
      if (Math.hypot(x - position.x, z - position.z) > radius) return;
      total += health;
      count++;
    });
    return count ? total / count : 0;
  }

  public detach(entity: SimulationEntity): void {
    this.invalidate();
    this.landscape?.detach(entity.id);
    if (this.state.detachedWork && (entity.machine?.emissions ?? 0) > epsilon)
      this.state.detachedWork.push(this.emission(entity));
    if (this.state.detachedWork && entity.machine?.utility) {
      const work = this.influence(entity);
      if (work.positive || work.negative) this.state.detachedWork.push(work);
    }
    const connected = new Set([entity.id]);
    for (const id of connected)
      for (const edge of this.state.connections) {
        if (edge.from === id) connected.add(edge.to);
        if (edge.to === id) connected.add(edge.from);
      }
    // Dismantling drains the affected connected system, including disabled branches.
    for (const id of connected) {
      const affected = this.context.get(id),
        data = affected?.machine?.utility;
      if (!data) continue;
      this.returnWater(data.water);
      this.returnWater(data.clean);
      this.context.mark(affected!, true);
    }
    this.state.connections = this.state.connections.filter(
      (e) => e.from !== entity.id && e.to !== entity.id,
    );
  }

  public finish(): void {
    const tick = this.context.resources.tick + 1;
    if (tick >= this.state.nextUpdate) {
      const entities = this.list();
      const emitters = this.emitters();
      if (this.landscape) {
        const work = [
          ...this.state.detachedWork!,
          ...entities.map((e) => this.influence(e)),
          ...emitters.map((e) => this.emission(e)),
        ].filter((entry) => entry.positive > 0 || entry.negative > 0);
        // Gardens came after these rules, so they are planted by the same shared helper.
        for (const { kind, position, positive } of work)
          if (isGreenhouse(kind) && positive > 0)
            this.state.gardens = withGarden(
              this.state.gardens ?? [],
              position,
              GREENHOUSES[kind].reach,
            );
        const returns = this.state.returnedWork!;
        const recovery = tick >= this.state.nextRecovery!;
        if (recovery) this.state.nextRecovery = tick + settings.recoveryTicks;
        if (
          work.length ||
          Object.keys(returns).length ||
          (recovery && this.landscape.recovery.active)
        ) {
          this.state.epoch = { work, returns, visits: 0, ...(recovery ? { recovery: true } : {}) };
          this.epoch = this.landscape.plan(work, returns, recovery);
        }
        this.state.detachedWork = [];
        this.state.returnedWork = {};
      } else {
        const influences = [
          ...entities.map((e) => ({
            id: e.id,
            cell: authoredCellAt(this.context.definition, e.building!.position)!,
            positive: e.machine!.utility!.positive,
            negative: e.machine!.utility!.negative,
          })),
          ...emitters.map((e) => ({
            id: e.id,
            cell: authoredCellAt(this.context.definition, e.building!.position)!,
            positive: 0,
            negative: e.machine!.emissions!,
          })),
        ];
        restoreCells(this.state.health, this.context.definition.grid.columns, influences);
      }
      for (const e of entities) {
        e.machine!.utility!.positive = 0;
        e.machine!.utility!.negative = 0;
      }
      for (const e of emitters) {
        e.machine!.emissions = 0;
        this.context.mark(e, true);
      }
      this.state.nextUpdate = tick + settings.cadenceTicks;
      if (
        !this.landscape &&
        !this.state.completed &&
        this.state.health.every((h) => h >= 100 - epsilon)
      ) {
        this.state.health.fill(100);
        this.state.completed = true;
        this.state.completedTick = tick;
      }
    }
    for (const e of this.list()) this.context.mark(e, true);
  }

  /** Each worker step credit runs one deterministic slice before the next gameplay tick. */
  public advanceEpoch(): boolean {
    if (!this.epoch) return true;
    for (let visit = 0; visit < 2048; visit++) {
      if (this.epoch.next().done) {
        this.epoch = undefined;
        delete this.state.epoch;
        return true;
      }
      this.state.epoch!.visits++;
    }
    return this.context.resources.tick + 1 < this.state.nextUpdate;
  }

  public summary(full = true, consume = false): EnvironmentSummary {
    const utilities = this.list();
    const batteries = utilities.filter((e) => e.building!.buildingId === 'battery');
    return {
      columns: this.context.definition.grid.columns,
      health: [...this.state.health],
      ...(this.landscape
        ? {
            landscapeHealth: this.landscape.publication(full, consume),
            localEcology: this.landscape.recovery.local(this.context.player.transform!.position),
          }
        : {}),
      sources: this.landscape
        ? this.state.sources.map((source) => ({
            ...source,
            cells: [],
            quality: this.quality(source),
            area: source.cells.length * this.context.definition.grid.metresPerCell ** 2,
          }))
        : structuredClone(this.state.sources),
      connections: this.state.connections.map((e) => ({ ...e })),
      junctionOverflows: Object.fromEntries(
        utilities.flatMap((e) => {
          const direction = e.machine!.utility!.overflow;
          return direction ? [[e.id, direction] as const] : [];
        }),
      ),
      gardens: this.state.gardens ?? [],
      weather: { ...this.state.weather },
      average:
        this.landscape?.average ??
        this.state.health.reduce((n, h) => n + h, 0) / this.state.health.length,
      restored: this.state.health.filter((h) => h >= 100 - epsilon).length,
      completed: this.state.completed,
      storedEnergy: batteries.reduce((n, e) => n + e.machine!.utility!.charge, 0),
      storageCapacity: batteries.length * settings.batteryJoules,
      renewableAvailable: this.renewableAvailable,
      renewableUsed: this.renewableUsed,
      coalUsed: this.coalUsed,
      batteryRate: this.batteryRate,
      forecastRenewable: this.forecastRenewable,
      pollutionRate: this.pollutionRate,
      restorationRate: this.restorationRate,
    };
  }
}
