import type { SaveFrame } from '@contracts/save-frame';
import { BuildingChanges, type FollowedWorld, type SaveFollower } from './save-follower';
import { machineRunsRecipe, RESEARCH_LAB_RULES } from '@content/first-factory';
import {
  FACTORY_SETTINGS as settings,
  MACHINES,
  RECYCLER_OUTCOMES,
  extractionTime,
  isPlaceable,
} from '@content/factory';
import {
  LEGACY_OPENING,
  nurseryRecipe,
  OPENING_SETTINGS,
  type OpeningRecipe,
} from '@content/opening';
import type { WaterFlow } from '@contracts/environment';
import type {
  FactoryCommand,
  FactoryJob,
  FactorySummary,
  FactoryTotals,
  FactoryUpdate,
  MachineData,
  MachineKind,
  MachineAlert,
  MachineAlertStatus,
  OpeningMachineSummary,
  PowerConnection,
  PowerNetworkMembers,
} from '@contracts/factory';
import { isExtractor, POWER_TERMINAL_ID } from '@contracts/factory';
import { isVehicleModel } from '@contracts/vehicle';
import type { ItemStack, WorldResources } from '@contracts/simulation';
import type { CommandResult, DepositView, WorldDefinition } from '@contracts/world';
import {
  emptyInventory,
  planSlotWithdrawal,
  planTransaction,
  quantity,
  transact,
} from './domain/inventory';
import type { ResearchSource } from './domain/research';
import { researchPrerequisitesMet } from '@core/research-prerequisites';
import type { OpeningContext, SimulationEntity } from './opening-context';
import { validateIndexedPlacement, type ParkedVehicle } from './factory-placement';
import { buildingDistance, ConstructionIndex } from './construction';
import { acceptsMachineMaterial } from '@content/machine-materials';
import { nearestPylon, validatePowerConnection } from './power-connection';
import { TransportSystem } from './transport';
import { emptyTransport, isTransportKind } from '@content/transport';
import {
  ENVIRONMENT_SETTINGS,
  energyRules,
  isUtilityKind,
  worksInJobs,
} from '@content/environment';
import { CANNING_JOBS, canningJob, WATER_CANISTER } from '@content/canisters';
import { newUtility, waterCapacity, waterSpace, waterVolume } from './water';
import { EnvironmentSystem } from './environment';
import { EnergySystem } from './energy';
import { AttentionTracker, ListTracker } from './list-tracker';
import { MachineSchedule } from './machine-schedule';
import type { PowerNetwork } from './power-network';
import { weatherFactors } from './weather';
import { FIXED_STEP_SECONDS } from './world-rules';
import { depositFlow, depositSealed, RESOURCE_GATE_RADIUS, resourceGate } from '@content/resources';

export interface FactoryContext extends OpeningContext {
  readonly definition: WorldDefinition;
  readonly machines: readonly SimulationEntity[];
  readonly resources: WorldResources;
  deposits(): DepositView[];
  vehicles?(): Iterable<ParkedVehicle>;
}

const stacks = (bag: MachineData['input']): ItemStack[] =>
  bag.slots.flatMap((s) => (s ? [{ ...s }] : []));

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

const alertStatus = (status: MachineData['status']): MachineAlertStatus | undefined =>
  status === 'missing-input' ||
  status === 'no-power' ||
  status === 'blocked' ||
  status === 'depleted' ||
  status === 'needs-restoration' ||
  status === 'restricted'
    ? status
    : undefined;

const machineAlert = (
  { id, building }: SimulationEntity,
  status: MachineAlertStatus,
): MachineAlert => ({ id, buildingId: building!.buildingId, status });

/** Only networks with a power source are listed. */
const networkMembers = ({ id, memberIds, sources }: PowerNetwork): PowerNetworkMembers[] =>
  id === null ? [] : [{ id, members: memberIds, sources }];

const NO_MEMBERS = { members: [], sources: {} };

export function newMachine(kind: MachineKind, id: string, deposit: string | null): MachineData {
  let seed = 2166136261;
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619) >>> 0;
  return {
    ...(isUtilityKind(kind) ? { utility: newUtility() } : {}),
    enabled: true,
    recipe: null,
    deposit,
    input: emptyInventory(MACHINES[kind].inputSlots),
    output: emptyInventory(MACHINES[kind].outputSlots),
    job: null,
    random: { state: seed || 1, sequence: [], cursor: 0 },
    requested: 0,
    allocated: 0,
    status: 'idle',
  };
}

function nextOutcome(machine: MachineData): ItemStack[] {
  const random = machine.random;
  if (random.cursor === random.sequence.length) {
    random.sequence = RECYCLER_OUTCOMES.map((_, i) => i);
    random.cursor = 0;
    for (let i = random.sequence.length - 1; i > 0; i--) {
      let state = random.state;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      random.state = state >>> 0;
      const j = random.state % (i + 1);
      [random.sequence[i], random.sequence[j]] = [random.sequence[j], random.sequence[i]];
    }
  }
  return RECYCLER_OUTCOMES[random.sequence[random.cursor++]].map((s) => ({ ...s }));
}

/** All stock, jobs and networks live on the existing ECS records. No clock or presentation APIs. */
export class FactorySystem {
  public readonly construction: ConstructionIndex;
  public readonly transport: TransportSystem;
  private readonly environment: EnvironmentSystem;
  private readonly energy: EnergySystem;
  public collisionChanged = false;
  private schedule?: MachineSchedule;
  private stale = false;
  private readonly changes = new BuildingChanges();
  /** The networks that last ran, which hold the power figures until the next step. */
  private networks: readonly PowerNetwork[] = [];
  /** Conveyor feeds by target, for tracing a recycler back to its extractor. */
  private upstream?: { connections: unknown; feeds: Map<string, string[]> };
  private readonly sentWires = new ListTracker<Readonly<PowerConnection>>();
  private readonly sentMembers = new ListTracker<PowerNetworkMembers>(
    (a, b) =>
      a.members.length === b.members.length && a.members.every((id, at) => id === b.members[at]),
  );
  private readonly sentAlerts = new AttentionTracker<MachineAlertStatus>();
  private extractedScrap = false;
  private collectedExtractorOutput = false;
  private deliveredScrap = false;
  private recycledDeliveredScrap = false;
  private collectedRecyclerOutput = false;
  private extractor?: SimulationEntity;
  private recycler?: SimulationEntity;
  private readonly deliveredBySource = new WeakMap<MachineData, Map<string, number>>();
  private readonly recyclerJobSources = new WeakMap<FactoryJob, readonly string[]>();

  public constructor(private readonly context: FactoryContext) {
    this.construction = new ConstructionIndex(
      context.definition,
      [...context.machines].flatMap((entity) => (entity.building ? [entity.building] : [])),
    );
    this.transport = new TransportSystem(
      context,
      (entity, source) => {
        this.extractedScrap = this.deliveredScrap = true;
        if (this.recycledDeliveredScrap) return;
        const machine = entity.machine!;
        const amounts = this.deliveredBySource.get(machine) ?? new Map<string, number>();
        amounts.set(source, (amounts.get(source) ?? 0) + 1);
        this.deliveredBySource.set(machine, amounts);
      },
      ({ id }) => this.schedule?.wake(id),
    );
    this.environment = new EnvironmentSystem(context);
    this.environment.refreshTopology();
    this.energy = new EnergySystem(context, this.environment, ({ id }) =>
      this.transport.stockChanged(id),
    );
    this.openingMachines(this.list());
  }

  /** Machines or cables changed. The next step rebuilds the schedule from the records. */
  private rewire(): void {
    this.stale = true;
  }

  /** Buildings were added, removed or moved. */
  public layoutChanged(): void {
    this.rewire();
    this.transport.invalidate();
    this.environment.invalidate();
  }

  /** Write everything back to the entity records, which then own the state. */
  public release(): void {
    this.schedule?.syncAll();
    this.schedule = undefined;
    this.transport.release();
    this.environment.release();
  }

  /** Bring one building's record up to date before it is read. */
  public sync(entity: SimulationEntity): void {
    if (entity.machine?.utility) this.environment.sync(entity.id);
    if (entity.machine) this.schedule?.sync(entity.id);
    else this.transport.sync(entity);
  }

  /** Litres a second through a building that holds water, or undefined for anything else. */
  public waterFlow(entity: SimulationEntity): WaterFlow | undefined {
    return entity.machine?.utility && waterCapacity(entity)
      ? this.environment.flow(entity)
      : undefined;
  }

  /** Stop measuring the water in buildings that nobody is looking at. */
  public unwatch(watched: ReadonlySet<string>): void {
    this.environment.unwatch(watched);
  }

  /** Copy some of what changed, so that less is left for the next save. */
  public prepareSave(): void {
    this.currentSchedule().prepareCopy();
  }

  /** The lasting parts of the factory, which the save worker is sent ahead of a save. */
  public followed(): FollowedWorld {
    return {
      buildings: this.context.machines,
      changes: this.changes,
      lists: {
        routes: this.state.transport!.connections,
        cables: this.state.connections,
        pipes: this.environment.state.connections,
      },
    };
  }

  /** Copy what changes as the factory runs, and whatever the save worker still lacks. */
  public save(
    follower: SaveFollower,
  ): Pick<SaveFrame, 'follow' | 'removed' | 'order' | 'belts' | 'machines'> {
    // First, because settling the belts after a load can replace their routes.
    const belts = this.transport.copy();
    const schedule = this.currentSchedule();
    this.environment.syncAll();
    return {
      ...follower.finish(this.followed()),
      belts,
      machines: schedule.copy(),
    };
  }

  private currentSchedule(): MachineSchedule {
    if (this.stale) {
      this.schedule?.syncAll();
      this.schedule = undefined;
      this.stale = false;
    }
    if (!this.schedule) {
      this.schedule = new MachineSchedule(this.list(), this.state.connections);
      this.openingMachines(this.schedule.entities);
    }
    return this.schedule;
  }

  /** The tutorial follows the first scrap extractor and the first recycler. */
  private openingMachines(machines: readonly SimulationEntity[]): void {
    this.extractor = machines.find(
      (entity) =>
        isExtractor(entity.building!.buildingId) &&
        this.context.get(entity.machine!.deposit!)?.deposit?.kind === 'scrap',
    );
    this.recycler = machines.find((entity) => entity.building!.buildingId === 'recycler');
  }

  private forgetWithdrawnScrap(machine: MachineData, count: number): void {
    const amounts = this.deliveredBySource.get(machine);
    for (const [origin, amount] of amounts ?? []) {
      // Slots merge identical items. Keep only the quantity guaranteed to remain.
      if (amount <= count) amounts!.delete(origin);
      else amounts!.set(origin, amount - count);
    }
  }

  private conveyorFeeds(): ReadonlyMap<string, readonly string[]> {
    // Transport replaces this list whenever a route changes.
    const connections = this.state.transport?.connections ?? [];
    if (this.upstream?.connections !== connections) {
      const feeds = new Map<string, string[]>();
      for (const edge of connections) {
        const sources = feeds.get(edge.to);
        if (sources) sources.push(edge.from);
        else feeds.set(edge.to, [edge.from]);
      }
      this.upstream = { connections, feeds };
    }
    return this.upstream.feeds;
  }

  private connectedExtractor(recycler: string, origins: readonly string[]): boolean {
    if (!origins.length) return false;
    const upstream = this.conveyorFeeds();
    const seen = new Set([recycler]);
    const visit = [recycler];
    for (const target of visit) {
      for (const source of upstream.get(target) ?? []) {
        if (origins.includes(source)) return true;
        if (seen.has(source) || !this.context.get(source)?.transport) continue;
        seen.add(source);
        visit.push(source);
      }
    }
    return false;
  }

  private get catalogue() {
    return this.context.catalogue ?? LEGACY_OPENING;
  }

  private get bag() {
    return this.context.player.inventory!;
  }

  private get state() {
    return this.context.resources.factory!;
  }

  private list() {
    return [...this.context.machines]
      .filter((e) => e.building && e.machine)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Spend one carried cable on a connection already known to be valid. */
  private wire(from: string, to: string): boolean {
    if (
      !transact(this.bag, [{ item: 'power-connection', quantity: 1 }], [], this.catalogue.content)
    )
      return false;
    // Published lists count as unchanged while they are the same array.
    this.state.connections = [
      ...this.state.connections,
      {
        id: this.context.allocateId('connection'),
        from,
        fromPort: POWER_TERMINAL_ID,
        to,
        toPort: POWER_TERMINAL_ID,
      },
    ];
    this.rewire();
    return true;
  }

  private near(entity: SimulationEntity): boolean {
    const building = entity.building;
    const player = this.context.player.transform!.position;
    return (
      !!building &&
      buildingDistance(this.context.definition, player, building) <= OPENING_SETTINGS.reach + 1e-9
    );
  }

  public command(command: FactoryCommand): CommandResult {
    this.collisionChanged = false;
    const { player, resources, definition } = this.context;
    if (player.opening!.handcraft) return result('busy');
    if (command.type === 'fluid-overflow') return this.environment.command(command);
    if (command.type === 'transport-configure' || command.type === 'transport-collect') {
      const belt = this.context.get(command.target);
      if (belt) this.changes.change(belt);
      return this.transport.command(command);
    }
    if (command.type === 'factory-place-active') {
      const toolbar = player.opening!.toolbar;
      const equipment = toolbar?.slots[toolbar.active];
      if (!isPlaceable(equipment) || equipment === 'power-connection')
        return result('invalid-request');
      return this.command({
        type: 'factory-place',
        equipment,
        cell: command.cell,
        rotation: command.rotation,
      });
    }
    if (command.type === 'factory-place') {
      // Vehicles deploy through the vehicle system; they never become buildings.
      if (isVehicleModel(command.equipment)) return result('invalid-request');
      const blueprint = this.catalogue.blueprints.find((b) => b.id === command.equipment)!;
      if (!resources.research[blueprint.technology]?.unlocked) return result('locked');
      const liveDeposits = new Set(
        this.context
          .deposits()
          .filter((deposit) => deposit.quantity > 0)
          .map((deposit) => deposit.id),
      );
      const placement = validateIndexedPlacement(
        this.construction,
        player.transform!,
        command.equipment,
        command.cell,
        command.rotation,
        (id) => liveDeposits.has(id),
        undefined,
        (id) => this.context.get(id)?.transport?.turn ?? 'straight',
        this.context.vehicles?.(),
      );
      if (!placement.valid) return result(placement.reason);
      if (
        !transact(this.bag, [{ item: command.equipment, quantity: 1 }], [], this.catalogue.content)
      )
        return result('missing-input');
      const id = this.context.allocateId('building');
      const building = { ...placement.building!, id };
      this.context.add({
        id,
        kind: 'building',
        transform: {
          position: { ...building.position },
          facing: 0,
          moving: false,
          sprinting: false,
        },
        building,
        ...(isTransportKind(command.equipment)
          ? { transport: { ...emptyTransport(), turn: placement.turn! } }
          : { machine: newMachine(command.equipment, id, placement.deposit ?? null) }),
      });
      this.changes.change(this.context.get(id)!);
      this.construction.add(building);
      this.layoutChanged();
      if (isUtilityKind(command.equipment)) this.environment.refreshTopology();
      this.collisionChanged = true;
      if (command.equipment === 'power-pylon') {
        const neighbour = nearestPylon(
          this.list().map((entity) => entity.building!),
          building,
        );
        // Without a cable in the bag the pylon still stands, to be wired later.
        if (neighbour) this.wire(neighbour.id, id);
      }
    } else if (command.type === 'factory-connect' || command.type === 'factory-connect-active') {
      if (command.type === 'factory-connect-active') {
        const toolbar = player.opening!.toolbar;
        if (toolbar?.slots[toolbar.active] !== 'power-connection') return result('invalid-request');
      }
      const from = this.context.get(command.from),
        to = this.context.get(command.to);
      if (!from?.machine || !to?.machine) return result('out-of-reach');
      const validation = validatePowerConnection(
        definition,
        {
          player: player.transform!,
          buildings: this.list().map((e) => e.building!),
          factory: { connections: this.state.connections },
        },
        from.id,
        to.id,
      );
      if (!validation.valid)
        return result(validation.reason === 'already-connected' ? 'busy' : 'out-of-reach');
      if (!resources.research['electrical-engineering']?.unlocked) return result('locked');
      if (!this.wire(from.id, to.id)) return result('missing-input');
    } else if (command.type === 'factory-disconnect') {
      const connection = this.state.connections.find((c) => c.id === command.connection);
      if (
        !connection ||
        ![connection.from, connection.to].some((id) => this.near(this.context.get(id)!))
      )
        return result('out-of-reach');
      if (
        !transact(
          this.bag,
          [],
          [
            // Removal hands back the cable itself, never its scrap value.
            { item: 'power-connection', quantity: 1 },
          ],
          this.catalogue.content,
        )
      )
        return result('capacity');
      this.state.connections = this.state.connections.filter((c) => c !== connection);
      this.rewire();
    } else {
      const target = this.context.get(command.target);
      if (target?.transport && command.type === 'factory-dismantle') {
        if (!this.near(target)) return result('out-of-reach');
        this.transport.sync(target);
        if (
          !transact(
            this.bag,
            [],
            [
              { item: target.building!.buildingId, quantity: 1 },
              ...target.transport.units.map((u) => ({ item: u.item, quantity: 1 })),
            ],
            this.catalogue.content,
          )
        )
          return result('capacity');
        this.transport.detach(target.id);
        this.environment.detach(target);
        this.changes.remove(target);
        this.context.remove(target.id);
        this.layoutChanged();
        this.construction.remove(target.building!);
        this.collisionChanged = true;
        this.context.mark(player, true);
        return result();
      }
      if (!target?.machine || !this.near(target)) return result('out-of-reach');
      this.schedule?.interrupt(target.id);
      const machine = target.machine,
        kind = target.building!.buildingId as MachineKind;
      if (command.type === 'factory-configure') {
        const recipe = this.catalogue.recipes.find((r) => r.id === command.recipe);
        if (
          command.recipe !== null &&
          (!recipe ||
            !machineRunsRecipe(
              kind,
              recipe,
              Object.keys(resources.research).filter((id) => resources.research[id].unlocked),
            ))
        )
          return result('invalid-request');
        if (machine.job && command.recipe !== machine.recipe) return result('busy');
        machine.enabled = command.enabled;
        machine.recipe = command.recipe;
        this.schedule?.networkOfEntity(target)?.refreshSources();
        if (machine.utility) this.environment.release();
      } else if (command.type === 'factory-collect-output') {
        const contents = stacks(machine.output);
        if (!contents.length) return result('missing-input');
        const bag = planTransaction(this.bag, [], contents, this.catalogue.content);
        if (!bag) return result('capacity');
        this.bag.slots = bag;
        machine.output.slots = machine.output.slots.map(() => null);
        if (isExtractor(kind) && contents.some(({ item }) => item === 'scrap'))
          this.collectedExtractorOutput = true;
        if (kind === 'recycler' && this.recycledDeliveredScrap) this.collectedRecyclerOutput = true;
      } else if (command.type === 'factory-transfer') {
        if (!Object.hasOwn(this.catalogue.content.items, command.item))
          return result('invalid-request');
        const loading = command.direction === 'load';
        if (
          loading &&
          (command.buffer !== 'input' ||
            !acceptsMachineMaterial(kind, machine.recipe, this.catalogue, command.item))
        )
          return result('invalid-request');
        const buffer = machine[command.buffer];
        const source = loading ? this.bag : buffer;
        const destination = loading ? buffer : this.bag;
        const stack = { item: command.item, quantity: command.quantity };
        const sourceSlots =
          command.sourceSlot === undefined
            ? planTransaction(source, [stack], [], this.catalogue.content)
            : planSlotWithdrawal(source, command.sourceSlot, stack);
        if (!sourceSlots) return result('missing-input');
        const destinationSlots = planTransaction(destination, [], [stack], this.catalogue.content);
        if (!destinationSlots) return result('capacity');
        source.slots = sourceSlots;
        destination.slots = destinationSlots;
        if (!loading) {
          if (kind === 'recycler' && command.buffer === 'input' && command.item === 'scrap')
            this.forgetWithdrawnScrap(machine, command.quantity);
          if (isExtractor(kind) && command.buffer === 'output' && command.item === 'scrap')
            this.collectedExtractorOutput = true;
          if (kind === 'recycler' && command.buffer === 'output' && this.recycledDeliveredScrap)
            this.collectedRecyclerOutput = true;
        }
      } else {
        const edges = this.state.connections.filter(
          (c) => c.from === target.id || c.to === target.id,
        );
        // A working machine is removed only after the player confirms, so a stray click in
        // deconstruct mode cannot tear down a running line.
        if (machine.status === 'working' && !command.confirmed) return result('busy');
        // Extraction's prospective result still belongs to its deposit until the output commit.
        const unfinished =
          machine.job && !isExtractor(kind)
            ? machine.job.remaining > 0
              ? machine.job.inputs
              : machine.job.outputs
            : [];
        const contents = [...stacks(machine.input), ...stacks(machine.output), ...unfinished];
        if (
          !transact(
            this.bag,
            [],
            [
              // Deconstruction returns the building and its cables, not their scrap value.
              { item: kind, quantity: 1 },
              ...(edges.length ? [{ item: 'power-connection', quantity: edges.length }] : []),
              ...contents,
            ],
            this.catalogue.content,
          )
        )
          return result('capacity');
        this.state.connections = this.state.connections.filter((c) => !edges.includes(c));
        this.transport.detach(target.id);
        // A canister handed back full keeps its water. Any other water drains to the lakes.
        if (unfinished.some(({ item }) => item === WATER_CANISTER)) this.environment.seal(target);
        // A tray that finished growing has used its water; an unfinished one gives it back.
        else if (kind === 'nursery' && machine.job?.remaining === 0)
          this.environment.useSetAside(target);
        this.environment.detach(target);
        this.changes.remove(target);
        this.context.remove(target.id);
        this.layoutChanged();
        this.construction.remove(target.building!);
        this.collisionChanged = true;
      }
      if (command.type !== 'factory-dismantle') {
        this.transport.stockChanged(target.id);
        this.context.mark(target, true);
      }
    }
    this.context.mark(player, true);
    return result();
  }

  private labReady(machine: MachineData): boolean {
    const { resources, player } = this.context;
    const technology = this.catalogue.technologies.find(
      (t) => t.id === player.opening!.researchQueue[0],
    );
    if (
      !technology ||
      resources.research[technology.id]?.unlocked ||
      !researchPrerequisitesMet(technology, resources.research)
    )
      return false;
    return technology.costs
      .filter((s) => (resources.research[technology.id]?.consumed[s.item] ?? 0) < s.quantity)
      .every((s) => quantity(machine.input, s.item) >= 1);
  }

  public step(delta: number): readonly ResearchSource[] {
    this.collisionChanged = false;
    this.transport.step();
    this.environment.begin(delta);
    if (this.context.resources.tick % ENVIRONMENT_SETTINGS.cadenceTicks === 0)
      this.openRestoredDeposits();
    const schedule = this.currentSchedule();
    const { networks, polled } = schedule;
    this.networks = networks;

    for (const node of schedule.takeAwake()) this.visit(schedule, node);
    for (const network of networks) {
      network.demand = network.runningWatts;
      network.drawn = 0;
    }
    for (const node of polled) this.request(schedule, node);
    this.energy.plan(networks, delta);

    for (const node of schedule.smelters) {
      const work = schedule.work(node, delta);
      if (work) this.emit(schedule.entities[node].machine!, work, delta);
    }
    for (const node of schedule.advance(delta)) {
      const entity = schedule.entities[node];
      if (!isExtractor(entity.building!.buildingId)) this.finishManufacture(entity);
      if (!this.commit(entity)) entity.machine!.status = 'blocked';
    }
    const labs: ResearchSource[] = [];
    for (const node of polled) {
      const lab = this.operate(schedule, node, delta);
      if (lab) labs.push(lab);
    }
    return labs;
  }

  /** Start a machine's next job, or record what it is waiting for. */
  private visit(schedule: MachineSchedule, node: number): void {
    const entity = schedule.entities[node];
    const machine = entity.machine!;
    const kind = entity.building!.buildingId as MachineKind;
    machine.requested = machine.allocated = 0;
    machine.status = machine.enabled ? 'idle' : 'disabled';
    if (!machine.enabled || !MACHINES[kind].watts) return;
    const finished = machine.job?.remaining === 0;
    if (finished && !this.commit(entity)) machine.status = 'blocked';
    else if (machine.job || this.prepare(entity)) {
      schedule.run(node);
      return;
    }
    // Deposits change without the extractor's own stock changing, so it keeps looking.
    // Water reaches a canning station or a nursery the same way.
    if (isExtractor(kind) || (worksInJobs(kind) && machine.input.slots.some(Boolean)))
      schedule.wakeNode(node);
  }

  /** Ask for power on behalf of a laboratory or water machine. */
  private request(schedule: MachineSchedule, node: number): void {
    const entity = schedule.entities[node];
    const machine = entity.machine!;
    const kind = entity.building!.buildingId as MachineKind;
    machine.requested = machine.allocated = 0;
    machine.status = machine.enabled ? 'idle' : 'disabled';
    if (!machine.enabled) return;
    machine.requested =
      kind !== 'laboratory'
        ? this.environment.demand(entity)
        : this.labReady(machine)
          ? MACHINES[kind].watts
          : 0;
    if (machine.requested) schedule.network(node).demand += machine.requested;
    else machine.status = this.unpowered(entity);
  }

  /** The state of a laboratory or water machine that has no use for power this tick. */
  private unpowered(entity: SimulationEntity): MachineData['status'] {
    const kind = entity.building!.buildingId;
    // Clean water runs through a treatment plant for free, so it works without power.
    if (kind === 'water-treatment' && this.environment.bypasses(entity)) return 'working';
    return (kind === 'water-pump' || kind === 'water-treatment') && waterSpace(entity) < 1e-8
      ? 'blocked'
      : 'missing-input';
  }

  /** Spend this tick's power in a laboratory or water machine. */
  private operate(
    schedule: MachineSchedule,
    node: number,
    delta: number,
  ): ResearchSource | undefined {
    const entity = schedule.entities[node];
    const machine = entity.machine!;
    if (!machine.requested) return undefined;
    const network = schedule.network(node);
    const { fraction } = network;
    machine.allocated = machine.requested * fraction;
    machine.status = fraction ? 'working' : 'no-power';
    if (!fraction) return undefined;
    if (entity.building!.buildingId !== 'laboratory') {
      network.drawn += this.environment.work(entity, delta * fraction);
      return undefined;
    }
    return {
      id: entity.id,
      kind: 'lab',
      inventory: machine.input,
      rate: RESEARCH_LAB_RULES.rate * fraction,
      onWork: (work) => {
        network.drawn += (work / RESEARCH_LAB_RULES.rate) * machine.requested;
        // Research may now take a kit, which makes room for a waiting belt.
        this.transport.stockChanged(entity.id);
      },
    };
  }

  /**
   * Only the coal a smelting recipe consumes pollutes, whether it is carbon for steel or fuel in
   * the coal-fired Smelter, spread evenly over the job's work. Mitigation research softens it.
   */
  private emit(machine: MachineData, seconds: number, delta: number): void {
    const recipe = this.catalogue.recipes.find((entry) => entry.id === machine.job?.recipe);
    const coal = recipe?.inputs.find((input) => input.item === 'coal')?.quantity ?? 0;
    if (!recipe || !coal) return;
    const emissions =
      (seconds / recipe.seconds) *
      coal *
      energyRules(this.catalogue).smeltingPollutionPerCoal *
      (this.context.resources.research['pollution-mitigation']?.unlocked ? 0.6 : 1);
    if (!emissions) return;
    machine.emissions = (machine.emissions ?? 0) + emissions;
    this.environment.pollutionRate += emissions / delta;
  }

  /** Gated deposits open once nearby land is restored; the latch survives later pollution. */
  private openRestoredDeposits(): void {
    for (const view of this.context.deposits()) {
      const gate = resourceGate(view.kind);
      if (!view.sealed || gate === null) continue;
      if (this.environment.landHealthAround(view.position, RESOURCE_GATE_RADIUS) < gate) continue;
      const entity = this.context.get(view.id)!;
      entity.deposit!.opened = true;
      this.context.mark(entity);
    }
  }

  private prepare(entity: SimulationEntity): boolean {
    const machine = entity.machine!,
      kind = entity.building!.buildingId;
    if (isExtractor(kind)) {
      const deposit = this.context.get(machine.deposit!)?.deposit;
      if (!deposit?.quantity) {
        machine.status = 'depleted';
        return false;
      }
      if (depositSealed(deposit)) {
        machine.status = 'needs-restoration';
        return false;
      }
      const site = this.context.get(machine.deposit!)!.transform!.position;
      const flow = depositFlow(
        deposit.kind,
        resourceGate(deposit.kind) === null
          ? 100
          : this.environment.landHealthAround(site, RESOURCE_GATE_RADIUS),
      );
      machine.job = {
        recipe: 'extract-scrap',
        remaining: extractionTime(kind, deposit.kind),
        inputs: [],
        outputCommitted: false,
        outputs: [
          { item: deposit.kind, quantity: Math.min(settings.extractionQuantity, deposit.quantity) },
        ],
        ...(flow < 1 ? { flow } : {}),
      };
      return true;
    }
    if (kind === 'canning-station') return this.prepareCanning(entity);
    const recipe: Pick<OpeningRecipe, 'id' | 'seconds' | 'inputs' | 'water'> | undefined =
      kind === 'recycler'
        ? {
            id: 'recycle-scrap',
            seconds: settings.recyclerSeconds,
            inputs: [{ item: 'scrap', quantity: settings.recyclerInput }],
          }
        : kind === 'nursery'
          ? nurseryRecipe(this.catalogue)
          : this.catalogue.recipes.find((r) => r.id === machine.recipe);
    if (!recipe || !recipe.inputs.every((s) => quantity(machine.input, s.item) >= s.quantity)) {
      machine.status = 'missing-input';
      return false;
    }
    if (recipe.water && !this.environment.setAside(entity, recipe.water)) {
      // A part-filled tank is only waiting. A dry one needs the player.
      if (waterVolume(machine.utility!.water) < 1e-8) machine.status = 'missing-input';
      return false;
    }
    const recyclerStock = kind === 'recycler' ? quantity(machine.input, 'scrap') : 0;
    if (!transact(machine.input, recipe.inputs, [], this.catalogue.content)) return false;
    this.transport.stockChanged(entity.id);
    machine.job = {
      recipe: recipe.id,
      remaining: recipe.seconds,
      inputs: recipe.inputs.map((s) => ({ ...s })),
      outputCommitted: false,
      outputs:
        kind === 'recycler'
          ? nextOutcome(machine)
          : this.catalogue.recipes.find((r) => r.id === recipe.id)!.outputs.map((s) => ({ ...s })),
    };
    if (kind === 'recycler' && !this.recycledDeliveredScrap) {
      const leftover = recyclerStock - settings.recyclerInput;
      const provenSources = [...(this.deliveredBySource.get(machine) ?? [])]
        .filter(([, amount]) => amount > leftover)
        .map(([source]) => source);
      if (provenSources.length) this.recyclerJobSources.set(machine.job, provenSources);
      this.forgetWithdrawnScrap(machine, settings.recyclerInput);
    }
    return true;
  }

  /** Take the first canister that can be filled or emptied now. */
  private prepareCanning(entity: SimulationEntity): boolean {
    const machine = entity.machine!;
    const { content } = this.catalogue;
    const loaded = CANNING_JOBS.filter(({ inputs }) => quantity(machine.input, inputs[0].item));
    if (!loaded.length) return false;
    const unloadable = loaded.filter(({ outputs }) =>
      planTransaction(machine.output, [], outputs, content),
    );
    if (!unloadable.length) {
      machine.status = 'blocked';
      return false;
    }
    const next = unloadable.find(({ id }) => this.environment.startCanning(entity, id));
    if (!next) {
      // A part-filled tank or a full one is only waiting. A dry one needs the player.
      if (waterVolume(machine.utility!.water) < 1e-8) machine.status = 'missing-input';
      return false;
    }
    transact(machine.input, next.inputs, [], content);
    this.transport.stockChanged(entity.id);
    machine.job = {
      recipe: next.id,
      remaining: next.seconds,
      inputs: next.inputs.map((s) => ({ ...s })),
      outputs: next.outputs.map((s) => ({ ...s })),
      outputCommitted: false,
    };
    return true;
  }

  private commit(entity: SimulationEntity): boolean {
    const machine = entity.machine!,
      job = machine.job!;
    const extraction = isExtractor(entity.building!.buildingId);
    const deposit = extraction ? this.context.get(machine.deposit!) : undefined;
    if (extraction) {
      const count = Math.min(settings.extractionQuantity, deposit?.deposit?.quantity ?? 0);
      if (!count) {
        machine.job = null;
        machine.status = 'depleted';
        return true;
      }
      job.outputs = [{ item: deposit!.deposit!.kind, quantity: count }];
    }
    if (!transact(machine.output, [], job.outputs, this.catalogue.content)) return false;
    this.transport.stockChanged(entity.id);
    for (const stack of job.outputs) {
      if (extraction) {
        if (stack.item === 'scrap') this.extractedScrap = true;
        deposit!.deposit!.quantity -= stack.quantity;
        this.context.resources.extractionTotals[stack.item] =
          (this.context.resources.extractionTotals[stack.item] ?? 0) + stack.quantity;
        this.context.mark(deposit!);
        // Only an empty deposit stops being solid.
        if (!deposit!.deposit!.quantity) this.collisionChanged = true;
      }
    }
    if (job.recipe === 'fill-canister') this.environment.seal(entity);
    else if (job.recipe === 'empty-canister') this.environment.pour(entity);
    else if (entity.building!.buildingId === 'nursery') this.environment.useSetAside(entity);
    machine.job = null;
    return true;
  }

  private finishManufacture(entity: SimulationEntity): void {
    const job = entity.machine!.job!;
    if (job.outputCommitted) return;
    // The one-operation pending buffer owns finished output even when the main buffer is full.
    job.outputCommitted = true;
    // Filling a canister makes nothing new.
    if (canningJob(job.recipe)) return;
    if (this.connectedExtractor(entity.id, this.recyclerJobSources.get(job) ?? []))
      this.recycledDeliveredScrap = true;
    for (const stack of job.outputs)
      if (stack.item !== 'scrap')
        this.context.resources.productionTotals[stack.item] =
          (this.context.resources.productionTotals[stack.item] ?? 0) + stack.quantity;
  }

  /** What changed since the last call, and the totals that are sent whole every time. */
  public publish(full: boolean): FactoryUpdate {
    const { connections } = this.state;
    const schedule = this.currentSchedule();
    return {
      totals: {
        ...this.totals(),
        opening: this.openingEvidence(),
        environment: this.environment.totals(full, true),
        networks: this.energy.networks(),
      },
      changes: {
        wires: this.sentWires.changes(connections, () => connections.map((c) => ({ ...c })), full),
        members: this.sentMembers.changes(
          schedule.networks,
          () => schedule.networks.flatMap(networkMembers),
          full,
        ),
        alerts: this.sentAlerts.changes(
          schedule.entities,
          (node) => alertStatus(schedule.status(node)),
          machineAlert,
          full,
        ),
        ...this.environment.changes(full),
        ...this.transport.changes(full),
      },
    };
  }

  /** The whole factory as it stands. */
  public summary(includeOpening = false): FactorySummary {
    const schedule = this.currentSchedule();
    const members = new Map(
      schedule.networks.flatMap(networkMembers).map((network) => [network.id, network]),
    );
    return {
      ...this.totals(),
      ...(includeOpening ? { opening: this.openingEvidence() } : {}),
      environment: this.environment.summary(),
      transport: this.transport.summary(),
      networks: this.energy
        .networks()
        .map((network) => ({ ...network, ...(members.get(network.id) ?? NO_MEMBERS) })),
      alerts: schedule.entities.flatMap((entity, node) => {
        const status = alertStatus(schedule.status(node));
        return status ? [machineAlert(entity, status)] : [];
      }),
      connections: this.state.connections.map((c) => ({ ...c })),
    };
  }

  private totals(): Omit<FactoryTotals, 'environment' | 'networks'> {
    let available = 0,
      requested = 0,
      drawn = 0;
    for (const network of this.networks) {
      available += network.supply;
      requested += network.demand;
      drawn += network.drawn;
    }
    return {
      ...weatherFactors(this.environment.state.weather, this.context.resources.tick),
      available,
      requested,
      used: drawn / FIXED_STEP_SECONDS,
      curtailed: Math.max(0, this.environment.renewableAvailable - this.environment.renewableUsed),
    };
  }

  private openingEvidence(): FactorySummary['opening'] {
    return {
      extractedScrap: this.extractedScrap,
      collectedExtractorOutput: this.collectedExtractorOutput,
      deliveredScrap: this.deliveredScrap,
      recycledDeliveredScrap: this.recycledDeliveredScrap,
      collectedRecyclerOutput: this.collectedRecyclerOutput,
      resumedWorkingLine: this.resumedWorkingLine(),
      extractor: this.openingMachine(this.extractor),
      recycler: this.openingMachine(this.recycler),
    };
  }

  private openingMachine(entity: SimulationEntity | undefined): OpeningMachineSummary | null {
    if (!entity) return null;
    this.sync(entity);
    const machine = entity.machine!;
    return {
      id: entity.id,
      status: machine.status,
      requested: machine.requested,
      allocated: machine.allocated,
      hasOutput: machine.output.slots.some(Boolean) || !!machine.job?.outputCommitted,
    };
  }

  private resumedWorkingLine(): boolean {
    const extractor = this.extractor;
    const recycler = this.recycler;
    if (!this.context.resumed || this.recycledDeliveredScrap || !extractor || !recycler)
      return false;
    const machine = recycler.machine!;
    const processed =
      machine.output.slots.some(Boolean) ||
      machine.job?.outputCommitted ||
      machine.random.cursor > 1 ||
      (machine.random.cursor > 0 && !machine.job);
    return !!processed && this.connectedExtractor(recycler.id, [extractor.id]);
  }

  public advanceEnvironment(): boolean {
    return this.environment.advanceEpoch();
  }

  public finishStep(delta: number): void {
    this.energy.settle(delta);
    this.environment.finish();
  }
}
