import { machineRunsRecipe, RESEARCH_LAB_RULES } from '@content/first-factory';
import {
  FACTORY_SETTINGS as settings,
  MACHINES,
  RECYCLER_OUTCOMES,
  isPlaceable,
} from '@content/factory';
import { LEGACY_OPENING, OPENING_SETTINGS } from '@content/opening';
import type {
  FactoryCommand,
  FactoryJob,
  FactorySummary,
  MachineData,
  MachineKind,
  MachineAlert,
  OpeningMachineSummary,
} from '@contracts/factory';
import { POWER_TERMINAL_ID } from '@contracts/factory';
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
import { researchReady, type ResearchSource } from './domain/research';
import type { OpeningContext, SimulationEntity } from './opening-context';
import { validateIndexedPlacement } from './factory-placement';
import { buildingDistance, ConstructionIndex } from './construction';
import { acceptsMachineMaterial } from '@content/machine-materials';
import { validatePowerConnection } from './power-connection';
import { TransportSystem } from './transport';
import { emptyTransport, isTransportKind } from '@content/transport';
import { ENVIRONMENT_SETTINGS, energyRules, isUtilityKind } from '@content/environment';
import { newUtility, waterSpace } from './water';
import { EnvironmentSystem } from './environment';
import { EnergySystem } from './energy';
import { weatherFactors } from './weather';
import {
  depositFlow,
  depositSealed,
  isResourceId,
  RESOURCE_GATE_RADIUS,
  resourceGate,
} from '@content/resources';

export interface FactoryContext extends OpeningContext {
  readonly definition: WorldDefinition;
  readonly machines: Iterable<SimulationEntity>;
  readonly resources: WorldResources;
  deposits(): DepositView[];
}

const stacks = (bag: MachineData['input']): ItemStack[] =>
  bag.slots.flatMap((s) => (s ? [{ ...s }] : []));

const result = (reason: CommandResult['reason'] = null): CommandResult => ({
  accepted: reason === null,
  reason,
});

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
  private readonly transport: TransportSystem;
  private readonly environment: EnvironmentSystem;
  private readonly energy: EnergySystem;
  public collisionChanged = false;
  private energyUsed = 0;
  private available = 0;
  private requested = 0;
  private supplies: ReadonlyMap<string, number> = new Map();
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
    this.transport = new TransportSystem(context, (entity, source) => {
      this.extractedScrap = this.deliveredScrap = true;
      if (this.recycledDeliveredScrap) return;
      const machine = entity.machine!;
      const amounts = this.deliveredBySource.get(machine) ?? new Map<string, number>();
      amounts.set(source, (amounts.get(source) ?? 0) + 1);
      this.deliveredBySource.set(machine, amounts);
    });
    this.environment = new EnvironmentSystem(context);
    this.environment.refreshTopology();
    this.energy = new EnergySystem(context, this.environment);
    this.openingMachines(this.list());
  }

  private openingMachines(machines: readonly SimulationEntity[]): void {
    this.extractor = machines.find(
      (entity) =>
        entity.building!.buildingId === 'extractor' &&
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

  private connectedExtractor(recycler: string, origins: readonly string[]): boolean {
    if (!origins.length) return false;
    const upstream = new Map<string, string[]>();
    for (const edge of this.state.transport?.connections ?? []) {
      const feeds = upstream.get(edge.to) ?? [];
      feeds.push(edge.from);
      upstream.set(edge.to, feeds);
    }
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
    if (command.type === 'transport-configure' || command.type === 'transport-collect')
      return this.transport.command(command);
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
      this.construction.add(building);
      if (isUtilityKind(command.equipment)) this.environment.refreshTopology();
      this.collisionChanged = true;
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
      if (
        !transact(this.bag, [{ item: 'power-connection', quantity: 1 }], [], this.catalogue.content)
      )
        return result('missing-input');
      this.state.connections.push({
        id: this.context.allocateId('connection'),
        from: from.id,
        fromPort: POWER_TERMINAL_ID,
        to: to.id,
        toPort: POWER_TERMINAL_ID,
      });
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
    } else {
      const target = this.context.get(command.target);
      if (target?.transport && command.type === 'factory-dismantle') {
        if (!this.near(target)) return result('out-of-reach');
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
        this.context.remove(target.id);
        this.construction.remove(target.building!);
        this.collisionChanged = true;
        this.context.mark(player, true);
        return result();
      }
      if (!target?.machine || !this.near(target)) return result('out-of-reach');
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
      } else if (command.type === 'factory-collect-output') {
        const contents = stacks(machine.output);
        if (!contents.length) return result('missing-input');
        const bag = planTransaction(this.bag, [], contents, this.catalogue.content);
        if (!bag) return result('capacity');
        this.bag.slots = bag;
        machine.output.slots = machine.output.slots.map(() => null);
        if (kind === 'extractor' && contents.some(({ item }) => item === 'scrap'))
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
          if (kind === 'extractor' && command.buffer === 'output' && command.item === 'scrap')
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
        const contents = [
          ...stacks(machine.input),
          ...stacks(machine.output),
          ...(machine.job && kind !== 'extractor'
            ? machine.job.remaining > 0
              ? machine.job.inputs
              : machine.job.outputs
            : []),
        ];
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
        this.environment.detach(target);
        this.context.remove(target.id);
        this.construction.remove(target.building!);
        this.collisionChanged = true;
      }
      if (command.type !== 'factory-dismantle') this.context.mark(target, true);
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
      !researchReady(
        technology,
        resources.research,
        (item) =>
          (isResourceId(item) ? resources.extractionTotals : resources.productionTotals)[item] ?? 0,
      )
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
    this.energyUsed = this.available = this.requested = 0;
    const machines = this.list();
    this.openingMachines(machines);
    const parents = new Map(machines.map((e) => [e.id, e.id]));

    const root = (id: string): string => {
      let next = id;
      while (parents.get(next) !== next) next = parents.get(next)!;
      return next;
    };

    for (const edge of this.state.connections) {
      const a = root(edge.from),
        b = root(edge.to);
      if (a !== b) parents.set(b, a);
    }
    const demands = new Map<string, number>();
    for (const entity of machines) {
      const machine = entity.machine!,
        kind = entity.building!.buildingId as MachineKind,
        network = root(entity.id);
      machine.requested = machine.allocated = 0;
      machine.status = machine.enabled ? 'idle' : 'disabled';
      if (!machine.enabled || !MACHINES[kind].watts) continue;
      if (machine.job?.remaining === 0 && !this.commit(entity)) {
        machine.status = 'blocked';
        continue;
      }
      if (isUtilityKind(kind)) {
        if (!this.environment.demand(entity)) {
          machine.status =
            kind === 'water-pump' && waterSpace(entity) < 1e-8 ? 'blocked' : 'missing-input';
          continue;
        }
      } else if (kind === 'laboratory') {
        if (!this.labReady(machine)) {
          machine.status = 'missing-input';
          continue;
        }
      } else if (!machine.job && !this.prepare(entity)) continue;
      machine.requested = isUtilityKind(kind)
        ? this.environment.demand(entity)
        : MACHINES[kind].watts;
      demands.set(network, (demands.get(network) ?? 0) + machine.requested);
    }
    const supplies = this.energy.plan(
      machines,
      new Map(machines.map((e) => [e.id, root(e.id)])),
      delta,
    );
    this.supplies = supplies;
    this.available = [...supplies.values()].reduce((a, b) => a + b, 0);
    this.requested = [...demands.values()].reduce((a, b) => a + b, 0);
    const labs: ResearchSource[] = [];
    for (const entity of machines) {
      const machine = entity.machine!,
        kind = entity.building!.buildingId as MachineKind;
      if (machine.requested) {
        const network = root(entity.id),
          fraction = Math.min(1, (supplies.get(network) ?? 0) / demands.get(network)!);
        machine.allocated = machine.requested * fraction;
        machine.status = !fraction ? 'no-power' : machine.job?.flow ? 'restricted' : 'working';
        if (kind === 'laboratory' && fraction)
          labs.push({
            id: entity.id,
            kind: 'lab',
            inventory: machine.input,
            rate: RESEARCH_LAB_RULES.rate * fraction,
            onWork: (work) => {
              const joules = (work / RESEARCH_LAB_RULES.rate) * machine.requested;
              this.energyUsed += joules;
              this.energy.record(entity, joules);
              this.context.mark(entity, true);
            },
          });
        else if (isUtilityKind(kind) && fraction) {
          const joules = this.environment.work(entity, delta * fraction);
          this.energyUsed += joules;
          this.energy.record(entity, joules);
        } else if (machine.job && fraction) {
          // Damaged land slows extraction: the machine runs, but its work advances less.
          const flow = machine.job.flow ?? 1;
          const time = Math.min(machine.job.remaining / flow, delta * fraction);
          const work = Math.min(machine.job.remaining, time * flow);
          machine.job.remaining = Math.max(0, machine.job.remaining - work);
          this.energyUsed += time * machine.requested;
          this.energy.record(entity, time * machine.requested);
          if (kind === 'coal-smelter' || kind === 'smelter') this.emit(machine, work, delta);
          if (machine.job.remaining < 1e-9) {
            machine.job.remaining = 0;
            if (kind !== 'extractor') this.finishManufacture(entity);
            if (!this.commit(entity)) machine.status = 'blocked';
          }
        }
      }
      this.context.mark(entity, true);
    }
    return labs;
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
    if (kind === 'extractor') {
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
        remaining: settings.extractionSeconds,
        inputs: [],
        outputCommitted: false,
        outputs: [
          { item: deposit.kind, quantity: Math.min(settings.extractionQuantity, deposit.quantity) },
        ],
        ...(flow < 1 ? { flow } : {}),
      };
      return true;
    }
    const recipe =
      kind === 'recycler'
        ? {
            id: 'recycle-scrap',
            seconds: settings.recyclerSeconds,
            inputs: [{ item: 'scrap', quantity: settings.recyclerInput }],
          }
        : this.catalogue.recipes.find((r) => r.id === machine.recipe);
    if (!recipe || !recipe.inputs.every((s) => quantity(machine.input, s.item) >= s.quantity)) {
      machine.status = 'missing-input';
      return false;
    }
    const recyclerStock = kind === 'recycler' ? quantity(machine.input, 'scrap') : 0;
    if (!transact(machine.input, recipe.inputs, [], this.catalogue.content)) return false;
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

  private commit(entity: SimulationEntity): boolean {
    const machine = entity.machine!,
      job = machine.job!;
    const extraction = entity.building!.buildingId === 'extractor';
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
    for (const stack of job.outputs) {
      if (extraction) {
        if (stack.item === 'scrap') this.extractedScrap = true;
        deposit!.deposit!.quantity -= stack.quantity;
        this.context.resources.extractionTotals[stack.item] =
          (this.context.resources.extractionTotals[stack.item] ?? 0) + stack.quantity;
        this.context.mark(deposit!);
        this.collisionChanged = true;
      }
    }
    machine.job = null;
    return true;
  }

  private finishManufacture(entity: SimulationEntity): void {
    const job = entity.machine!.job!;
    if (job.outputCommitted) return;
    // The one-operation pending buffer owns finished output even when the main buffer is full.
    job.outputCommitted = true;
    if (this.connectedExtractor(entity.id, this.recyclerJobSources.get(job) ?? []))
      this.recycledDeliveredScrap = true;
    for (const stack of job.outputs)
      if (stack.item !== 'scrap')
        this.context.resources.productionTotals[stack.item] =
          (this.context.resources.productionTotals[stack.item] ?? 0) + stack.quantity;
  }

  public summary(includeOpening = false, full = true, publish = false): FactorySummary {
    const factors = weatherFactors(this.environment.state.weather, this.context.resources.tick);
    const used = this.energyUsed / 0.05;
    return {
      ...(includeOpening
        ? {
            opening: {
              extractedScrap: this.extractedScrap,
              collectedExtractorOutput: this.collectedExtractorOutput,
              deliveredScrap: this.deliveredScrap,
              recycledDeliveredScrap: this.recycledDeliveredScrap,
              collectedRecyclerOutput: this.collectedRecyclerOutput,
              resumedWorkingLine: this.resumedWorkingLine(),
              extractor: this.openingMachine(this.extractor),
              recycler: this.openingMachine(this.recycler),
            },
          }
        : {}),
      environment: this.environment.summary(full, publish),
      transport: this.transport.summary(),
      ...factors,
      available: this.available,
      requested: this.requested,
      used,
      curtailed: Math.max(0, this.environment.renewableAvailable - this.environment.renewableUsed),
      networks: this.energy.networks(this.supplies),
      alerts: this.alerts(),
      connections: this.state.connections.map((c) => ({ ...c })),
    };
  }

  private alerts(): MachineAlert[] {
    const alerts: MachineAlert[] = [];
    for (const entity of this.list()) {
      const status = entity.machine!.status;
      if (
        status === 'missing-input' ||
        status === 'no-power' ||
        status === 'blocked' ||
        status === 'depleted' ||
        status === 'needs-restoration' ||
        status === 'restricted'
      )
        alerts.push({ id: entity.id, buildingId: entity.building!.buildingId, status });
    }
    return alerts;
  }

  private openingMachine(entity: SimulationEntity | undefined): OpeningMachineSummary | null {
    if (!entity) return null;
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
