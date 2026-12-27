import type { SaveFrame } from '@contracts/save-frame';
import { BuildingChanges, type FollowedWorld, type SaveFollower } from './save-follower';
import { machineRunsRecipe, RESEARCH_LAB_RULES } from '@content/first-factory';
import { MACHINES, isPlaceable } from '@content/factory';
import { LEGACY_OPENING, OPENING_SETTINGS } from '@content/opening';
import type { WaterFlow } from '@contracts/environment';
import type {
  FactoryCommand,
  FactorySummary,
  FactoryTotals,
  FactoryUpdate,
  MachineData,
  MachineKind,
  MachineAlert,
  MachineAlertStatus,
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
import { FirstScrapLine } from './first-scrap-line';
import { MachineJobs } from './machine-jobs';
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
import { WATER_CANISTER } from '@content/canisters';
import { newUtility, waterCapacity, waterSpace } from './water';
import { EnvironmentSystem } from './environment';
import { EnergySystem } from './energy';
import { AttentionTracker, ListTracker } from './list-tracker';
import { MachineSchedule } from './machine-schedule';
import type { PowerNetwork } from './power-network';
import { weatherFactors } from './weather';
import { FIXED_STEP_SECONDS } from './world-rules';
import { RESOURCE_GATE_RADIUS, resourceGate } from '@content/resources';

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
  private readonly sentWires = new ListTracker<Readonly<PowerConnection>>();
  private readonly sentMembers = new ListTracker<PowerNetworkMembers>(
    (a, b) =>
      a.members.length === b.members.length && a.members.every((id, at) => id === b.members[at]),
  );
  private readonly sentAlerts = new AttentionTracker<MachineAlertStatus>();
  private readonly firstLine: FirstScrapLine;
  private readonly jobs: MachineJobs;

  public constructor(private readonly context: FactoryContext) {
    this.construction = new ConstructionIndex(
      context.definition,
      [...context.machines].flatMap((entity) => (entity.building ? [entity.building] : [])),
    );
    this.firstLine = new FirstScrapLine(context, (entity) => this.sync(entity));
    this.transport = new TransportSystem(
      context,
      (entity, source) => this.firstLine.delivered(entity.machine!, source),
      ({ id }) => this.schedule?.wake(id),
    );
    this.environment = new EnvironmentSystem(context);
    this.environment.refreshTopology();
    this.energy = new EnergySystem(context, this.environment, ({ id }) =>
      this.transport.stockChanged(id),
    );
    this.jobs = new MachineJobs(context, this.environment, this.transport, this.firstLine);
    this.firstLine.follow(this.list());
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
      this.firstLine.follow(this.schedule.entities);
    }
    return this.schedule;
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
        this.firstLine.collected(kind, contents);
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
          if (command.buffer === 'output') this.firstLine.collected(kind, [stack]);
          else if (kind === 'recycler' && command.item === 'scrap')
            this.firstLine.withdrawn(machine, command.quantity);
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
      if (!isExtractor(entity.building!.buildingId)) this.jobs.finish(entity);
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
    else if (machine.job || this.jobs.start(entity)) {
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

  /** Move a finished job into the output, unless there is no room. */
  private commit(entity: SimulationEntity): boolean {
    const { delivered, emptiedDeposit } = this.jobs.commit(entity);
    // Only an empty deposit stops being solid.
    if (emptiedDeposit) this.collisionChanged = true;
    return delivered;
  }

  /** What changed since the last call, and the totals that are sent whole every time. */
  public publish(full: boolean): FactoryUpdate {
    const { connections } = this.state;
    const schedule = this.currentSchedule();
    return {
      totals: {
        ...this.totals(),
        opening: this.firstLine.evidence(),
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
      ...(includeOpening ? { opening: this.firstLine.evidence() } : {}),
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

  public advanceEnvironment(): boolean {
    return this.environment.advanceEpoch();
  }

  public finishStep(delta: number): void {
    this.energy.settle(delta);
    this.environment.finish();
  }
}
