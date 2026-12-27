import type {
  EnvironmentResources,
  EnvironmentSummary,
  EnvironmentTotals,
  FluidCommand,
  FluidConnection,
  Garden,
  WaterBatch,
  WaterFlow,
} from '@contracts/environment';
import type { FactoryChanges, JunctionOverflow } from '@contracts/factory';
import type { BuildingView, CommandResult, WorldDefinition, WorldPosition } from '@contracts/world';
import type { SimulationEntity } from './opening-context';
import type { FactoryContext } from './factory';
import {
  ENVIRONMENT_SETTINGS as settings,
  energyRules,
  GREENHOUSES,
  isGreenhouse,
  UTILITIES,
  isUtilityKind,
  worksInJobs,
} from '@content/environment';
import {
  authoredCellAt,
  buildingDistance,
  landscapeShoreline,
  shorelineCell,
} from './construction';
import { OPENING_SETTINGS } from '@content/opening';
import { CANNING_SETTINGS, type CanningJobId } from '@content/canisters';
import {
  addWater,
  consumeWater,
  lakeSources,
  takeWater,
  waterQuality,
  waterSpace,
  waterVolume,
} from './water';
import { advanceWeather, newWeather } from './weather';
import { restoreCells } from './restoration';
import { LandscapeHealth } from './landscape-health';
import { ListTracker } from './list-tracker';
import { withGarden } from './gardens';
import { FlowMeter } from './flow-meter';
import { WaterNetwork } from './water-network';
import { automaticFluidRoutes, fluidPairKey, fluidRouteKey } from './fluid-topology';

const epsilon = 1e-8;

export function newEnvironment(definition: WorldDefinition): EnvironmentResources {
  return {
    health: definition.terrain.map(() => 0),
    ...(definition.landscape
      ? {
          landscapeHealth: {},
          returnedWork: {},
          detachedWork: [],
          nextRecovery: settings.recoveryTicks,
          suppressedLand: {},
        }
      : {}),
    sources: lakeSources(definition),
    weather: newWeather(),
    connections: [],
    nextUpdate: settings.cadenceTicks,
    completed: false,
    completedTick: null,
  };
}

const byId = (a: SimulationEntity, b: SimulationEntity) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const emitsWhileSmelting = ({ building, machine }: SimulationEntity) =>
  building?.buildingId === 'smelter' ||
  building?.buildingId === 'coal-smelter' ||
  machine?.emissions !== undefined;

const processesWater = ({ building }: SimulationEntity) =>
  building!.buildingId === 'water-return' || building!.buildingId === 'water-treatment';

/** One shared list, so having no gardens is not a change. */
const NO_GARDENS: readonly Garden[] = [];

export class EnvironmentSystem {
  /** All are in ID order and kept until buildings change. */
  private utilities?: readonly SimulationEntity[];
  private processors?: readonly SimulationEntity[];
  private smelters?: readonly SimulationEntity[];
  private batteries?: readonly SimulationEntity[];
  private overflows?: readonly JunctionOverflow[];
  private readonly sentPipes = new ListTracker<Readonly<FluidConnection>>();
  private readonly sentOverflows = new ListTracker<JunctionOverflow>();
  private readonly sentGardens = new ListTracker<Garden>();
  private readonly landscape?: LandscapeHealth;
  /** Owns the water in plain pipes until the layout changes. Without one, the records do. */
  private network?: WaterNetwork;
  /** Only the buildings that someone is looking at are measured. */
  private readonly meters = new Map<string, FlowMeter>();
  private epoch?: Generator<void, void>;
  /** Where this tick began with unsettled pollution, collected when something first asks. */
  private pollution?: readonly WorldPosition[];
  private mixed = false;
  private readonly bypassed = new Map<string, number>();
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
    this.batteries = undefined;
    this.overflows = undefined;
    this.processors = undefined;
    this.smelters = undefined;
  }

  /** Write all water back to the entity records, which then own it. */
  public release(): void {
    this.network?.release();
    this.network = undefined;
  }

  /** Bring one building's record up to date before it is read. */
  public sync(id: string): void {
    this.network?.sync(id);
  }

  /** Bring every building's record up to date. */
  public syncAll(): void {
    this.network?.release();
  }

  /** Water crossing a building's ports. Asking starts a meter, which runs until `unwatch`. */
  public flow({ id }: SimulationEntity): WaterFlow {
    let meter = this.meters.get(id);
    if (!meter) {
      this.meters.set(id, (meter = new FlowMeter(this.context.resources.stepSeconds)));
      if (this.network) meter.record(this.network.moved(id));
    }
    return meter.rate;
  }

  /** Stop measuring every building that is not in `watched`. */
  public unwatch(watched: ReadonlySet<string>): void {
    for (const id of this.meters.keys()) if (!watched.has(id)) this.meters.delete(id);
  }

  /** Whether clean water went through a treatment plant this tick without needing any work. */
  public bypasses({ id }: SimulationEntity): boolean {
    return (this.bypassed.get(id) ?? 0) > epsilon;
  }

  private list(): readonly SimulationEntity[] {
    return (this.utilities ??= [...this.context.machines]
      .filter((e) => e.machine?.utility && e.building)
      .sort(byId));
  }

  public refreshTopology(): void {
    this.release();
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
    this.overflows = undefined;
    this.context.mark(entity, true);
    return result();
  }

  private connect(): WaterNetwork {
    for (const entity of this.list()) {
      const kind = entity.building!.buildingId;
      if (kind === 'water-pump' || kind === 'water-return')
        entity.machine!.utility!.source = this.sourceFor(entity);
    }
    return new WaterNetwork(
      this.list(),
      this.state.connections,
      (lake) => this.lake(lake).volume > epsilon,
    );
  }

  private lake(id: string) {
    return this.state.sources.find((source) => source.id === id)!;
  }

  private polluted(): readonly WorldPosition[] {
    return (this.pollution ??= [
      ...this.list().filter((e) => e.machine!.utility!.negative > epsilon),
      ...this.emitters(),
    ].map((entity) => entity.building!.position));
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
    this.pollution = undefined;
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
    this.network ??= this.connect();
    this.network.flow(delta);
    for (const [id, meter] of this.meters) meter.record(this.network.moved(id));
    for (const entity of (this.processors ??= this.list().filter(processesWater))) {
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
        if (!amount) continue;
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
      !this.landscape.hasRoom(entity.id, entity.building!.position, kind, () => this.polluted())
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

  /**
   * Set aside the water of the next canister: from the station's tank to fill one, or out of a
   * filled one to empty it. Returns false without enough water or enough room.
   */
  public startCanning(entity: SimulationEntity, job: CanningJobId): boolean {
    const data = entity.machine!.utility!;
    const filling = job === 'fill-canister';
    const ready = filling ? waterVolume(data.water) : waterSpace(entity);
    if (ready < CANNING_SETTINGS.litres - epsilon) return false;
    data.clean = takeWater(
      filling ? data.water : (this.state.canned ??= []),
      CANNING_SETTINGS.litres,
    );
    return true;
  }

  /** The water set aside at a station leaves with a filled canister. */
  public seal({ machine }: SimulationEntity): void {
    addWater((this.state.canned ??= []), machine!.utility!.clean);
    machine!.utility!.clean = [];
  }

  /** The water set aside at a station joins its tank. */
  public pour({ machine }: SimulationEntity): void {
    addWater(machine!.utility!.water, machine!.utility!.clean);
    machine!.utility!.clean = [];
  }

  /** Set aside clean water from a building's tank for its next job, or return false without enough. */
  public setAside({ machine }: SimulationEntity, litres: number): boolean {
    const data = machine!.utility!;
    if (waterVolume(data.water) < litres - epsilon) return false;
    data.clean = takeWater(data.water, litres);
    return true;
  }

  /** The water set aside at a building went into what it made. */
  public useSetAside({ machine }: SimulationEntity): void {
    const data = machine!.utility!;
    consumeWater(this.state.sources, data.clean, waterVolume(data.clean));
    data.clean = [];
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
    if (!entity.machine?.utility) return;
    this.release();
    const neighbours = new Map<string, string[]>();
    for (const { from, to } of this.state.connections)
      for (const [id, next] of [
        [from, to],
        [to, from],
      ]) {
        const joined = neighbours.get(id);
        if (joined) joined.push(next);
        else neighbours.set(id, [next]);
      }
    const connected = new Set([entity.id]);
    for (const id of connected) for (const next of neighbours.get(id) ?? []) connected.add(next);
    // Dismantling drains the affected connected system, including disabled branches. Water that a
    // neighbour has set aside is already part of its job, so it stays there until the job ends.
    for (const id of connected) {
      const affected = this.context.get(id),
        data = affected?.machine?.utility;
      if (!data) continue;
      this.returnWater(data.water);
      if (id === entity.id || !worksInJobs(affected!.building!.buildingId))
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
        for (const { kind, position, positive } of work)
          if (isGreenhouse(kind) && positive > 0)
            this.state.gardens = withGarden(
              this.state.gardens ?? NO_GARDENS,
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

  /** Changes to the pipes since the last call. */
  public changes(full: boolean): Pick<FactoryChanges, 'pipes' | 'overflows' | 'gardens'> {
    const { connections, gardens = NO_GARDENS } = this.state;
    const overflows = this.listOverflows();
    return {
      pipes: this.sentPipes.changes(connections, () => connections.map((e) => ({ ...e })), full),
      overflows: this.sentOverflows.changes(overflows, () => overflows, full),
      gardens: this.sentGardens.changes(gardens, () => gardens, full),
    };
  }

  private listOverflows(): readonly JunctionOverflow[] {
    return (this.overflows ??= this.list().flatMap(({ id, machine }) => {
      const direction = machine!.utility!.overflow;
      return direction ? [{ id, direction }] : [];
    }));
  }

  public summary(): EnvironmentSummary {
    return {
      ...this.totals(),
      connections: this.state.connections.map((e) => ({ ...e })),
      junctionOverflows: Object.fromEntries(
        this.listOverflows().map(({ id, direction }) => [id, direction]),
      ),
      gardens: this.state.gardens ?? NO_GARDENS,
    };
  }

  /** Everything that does not grow with the factory. */
  public totals(full = true, consume = false): EnvironmentTotals {
    const batteries = (this.batteries ??= this.list().filter(
      (e) => e.building!.buildingId === 'battery',
    ));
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
