import { CANNING_JOBS, canningJob } from '@content/canisters';
import { extractionTime, FACTORY_SETTINGS as settings, RECYCLER_OUTCOMES } from '@content/factory';
import { LEGACY_OPENING, nurseryRecipe, type OpeningRecipe } from '@content/opening';
import { depositFlow, depositSealed, RESOURCE_GATE_RADIUS, resourceGate } from '@content/resources';
import { isExtractor, type MachineData } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import { planTransaction, quantity, transact } from './domain/inventory';
import type { EnvironmentSystem } from './environment';
import type { FactoryContext } from './factory';
import type { FirstScrapLine } from './first-scrap-line';
import type { SimulationEntity } from './opening-context';
import type { TransportSystem } from './transport';
import { waterVolume } from './water';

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

interface CommittedJob {
  /** False while the output has no room for the products. */
  readonly delivered: boolean;
  /** An extractor took the last of its deposit. */
  readonly emptiedDeposit: boolean;
}

/** Starts and finishes the jobs that machines work through: their materials in and products out. */
export class MachineJobs {
  public constructor(
    private readonly context: FactoryContext,
    private readonly environment: EnvironmentSystem,
    private readonly transport: TransportSystem,
    private readonly firstLine: FirstScrapLine,
  ) {}

  private get catalogue() {
    return this.context.catalogue ?? LEGACY_OPENING;
  }

  /** Take the materials for the next job, or record why the machine cannot start one. */
  public start(entity: SimulationEntity): boolean {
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
    if (kind === 'recycler')
      this.firstLine.recycling(
        machine,
        machine.job,
        settings.recyclerInput,
        recyclerStock - settings.recyclerInput,
      );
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

  /** Put a finished job's products in the output. They stay in the job while there is no room. */
  public commit(entity: SimulationEntity): CommittedJob {
    const machine = entity.machine!,
      job = machine.job!;
    const extraction = isExtractor(entity.building!.buildingId);
    const deposit = extraction ? this.context.get(machine.deposit!) : undefined;
    if (extraction) {
      const count = Math.min(settings.extractionQuantity, deposit?.deposit?.quantity ?? 0);
      if (!count) {
        machine.job = null;
        machine.status = 'depleted';
        return { delivered: true, emptiedDeposit: false };
      }
      job.outputs = [{ item: deposit!.deposit!.kind, quantity: count }];
    }
    if (!transact(machine.output, [], job.outputs, this.catalogue.content))
      return { delivered: false, emptiedDeposit: false };
    this.transport.stockChanged(entity.id);
    for (const stack of job.outputs) {
      if (extraction) {
        this.firstLine.extracted(stack.item);
        deposit!.deposit!.quantity -= stack.quantity;
        this.context.resources.extractionTotals[stack.item] =
          (this.context.resources.extractionTotals[stack.item] ?? 0) + stack.quantity;
        this.context.mark(deposit!);
      }
    }
    if (job.recipe === 'fill-canister') this.environment.seal(entity);
    else if (job.recipe === 'empty-canister') this.environment.pour(entity);
    else if (entity.building!.buildingId === 'nursery') this.environment.useSetAside(entity);
    machine.job = null;
    return { delivered: true, emptiedDeposit: extraction && !deposit!.deposit!.quantity };
  }

  /** Count what a finished job made, once, whether or not the output has room for it. */
  public finish(entity: SimulationEntity): void {
    const job = entity.machine!.job!;
    if (job.outputCommitted) return;
    // The one-operation pending buffer owns finished output even when the main buffer is full.
    job.outputCommitted = true;
    // Filling a canister makes nothing new.
    if (canningJob(job.recipe)) return;
    this.firstLine.finished(entity.id, job);
    for (const stack of job.outputs)
      if (stack.item !== 'scrap')
        this.context.resources.productionTotals[stack.item] =
          (this.context.resources.productionTotals[stack.item] ?? 0) + stack.quantity;
  }
}
