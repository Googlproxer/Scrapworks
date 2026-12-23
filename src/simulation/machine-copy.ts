import type { UtilityData, WaterBatch } from '@contracts/environment';
import type { FactoryJob, MachineData } from '@contracts/factory';
import type { SavedMachines } from '@contracts/save-frame';
import type { InventoryData, ItemStack } from '@contracts/simulation';

const STATUSES = [
  'idle',
  'disabled',
  'missing-input',
  'no-power',
  'working',
  'blocked',
  'depleted',
  'needs-restoration',
  'restricted',
] as const satisfies readonly MachineData['status'][];
const DIRECTIONS = [
  'north',
  'east',
  'south',
  'west',
] as const satisfies readonly UtilityData['overflow'][];
const PHASES = [
  'off',
  'starting',
  'running',
  'stopping',
] as const satisfies readonly UtilityData['phase'][];

const ENABLED = 1;
const EMISSIONS = 2;
const UTILITY = 4;
const JOB = 8;
const COMMITTED = 16;
const FLOW = 32;

/** A field that is added to a record and not copied here fails to compile, instead of being lost. */
type Copied<Record, Field extends keyof Record> = [Exclude<keyof Record, Field>] extends [never]
  ? true
  : never;

true satisfies Copied<
  MachineData,
  | 'utility'
  | 'enabled'
  | 'recipe'
  | 'deposit'
  | 'input'
  | 'output'
  | 'job'
  | 'random'
  | 'requested'
  | 'allocated'
  | 'emissions'
  | 'status'
>;
true satisfies Copied<
  FactoryJob,
  'recipe' | 'remaining' | 'inputs' | 'outputs' | 'outputCommitted' | 'flow'
>;
true satisfies Copied<
  UtilityData,
  | 'water'
  | 'clean'
  | 'source'
  | 'overflow'
  | 'charge'
  | 'fuelEnergy'
  | 'phase'
  | 'transition'
  | 'hold'
  | 'positive'
  | 'negative'
  | 'generated'
>;

/** Where running machines stand, which their records leave out until they are synced. */
export interface RunningMachines {
  isRunning(node: number): boolean;
  /** Bring one record up to date. */
  syncNode(node: number): void;
  status(node: number): MachineData['status'];
  /** Watts that the machine asks for. */
  watts(node: number): number;
  /** Watts that it receives. */
  allocated(node: number): number;
  /** Seconds of its job that are left. */
  remaining(node: number): number;
}

/** Room kept for the stacks of a job that has not started. */
const JOB_STACKS = 4;
/** Places in a machine's numbers that change while its job runs. */
const STATUS_AT = 1;
const REQUESTED_AT = 1;
const ALLOCATED_AT = 2;
const REMAINING_AT = 3;
/** The least that is copied each tick. */
const MINIMUM_SHARE = 512;
/** Machines that keep changing are copied again within this many ticks. */
const COPY_TICKS = 4;

/**
 * Keeps every machine record copied as numbers, so that a save only has to copy those. A machine is
 * copied again after it was visited or its stock changed; one that is only working is not.
 */
export class MachineCopies {
  private readonly texts: (string | null)[] = [null];
  private readonly codes = new Map<string | null, number>([[null, 0]]);
  private lastText: string | null = null;
  private lastCode = 0;
  private whole: Int32Array;
  private exact: Float64Array;
  /** Where the next number goes. */
  private wholeAt = 0;
  private exactAt = 0;
  /** Where unused room begins. */
  private wholeEnd = 0;
  private exactEnd = 0;
  /** Each machine's place in the numbers, and the room it has there. */
  private readonly wholeStart: Int32Array;
  private readonly exactStart: Int32Array;
  private readonly wholeRoom: Int32Array;
  private readonly exactRoom: Int32Array;
  private readonly outdated: Uint8Array;
  private queue: number[];

  /** `restless` machines change every tick, so they are only copied for a save. */
  public constructor(
    private readonly machines: readonly MachineData[],
    private readonly restless: readonly number[],
  ) {
    const size = machines.length;
    this.whole = new Int32Array(size * 32);
    this.exact = new Float64Array(size * 6);
    this.wholeStart = new Int32Array(size);
    this.exactStart = new Int32Array(size);
    this.wholeRoom = new Int32Array(size);
    this.exactRoom = new Int32Array(size);
    this.outdated = new Uint8Array(size).fill(1);
    const skipped = new Set(restless);
    this.queue = [...machines.keys()].filter((node) => !skipped.has(node));
  }

  /** A machine's record changed, or is about to. */
  public change(node: number): void {
    if (this.outdated[node]) return;
    this.outdated[node] = 1;
    this.queue.push(node);
  }

  /** Copy a share of the machines that changed. */
  public advance(): void {
    this.update(Math.max(MINIMUM_SHARE, Math.ceil(this.machines.length / COPY_TICKS)));
  }

  private update(limit: number): void {
    const count = Math.min(limit, this.queue.length);
    for (let at = 0; at < count; at++) {
      this.write(this.queue[at]);
      this.outdated[this.queue[at]] = 0;
    }
    this.queue = count < this.queue.length ? this.queue.slice(count) : [];
  }

  /** Every machine as it is now. */
  public copy(running: RunningMachines): SavedMachines {
    this.update(Infinity);
    for (const node of this.restless) {
      running.syncNode(node);
      this.write(node);
    }
    for (let node = 0; node < this.machines.length; node++) {
      if (!running.isRunning(node)) continue;
      this.whole[this.wholeStart[node] + STATUS_AT] = STATUSES.indexOf(running.status(node));
      const exact = this.exactStart[node];
      this.exact[exact + REQUESTED_AT] = running.watts(node);
      this.exact[exact + ALLOCATED_AT] = running.allocated(node);
      this.exact[exact + REMAINING_AT] = running.remaining(node);
    }
    return {
      texts: [...this.texts],
      whole: this.whole.slice(0, this.wholeEnd),
      exact: this.exact.slice(0, this.exactEnd),
      wholeStart: this.wholeStart.slice(),
      exactStart: this.exactStart.slice(),
    };
  }

  private code(text: string | null): number {
    if (text === this.lastText) return this.lastCode;
    let code = this.codes.get(text);
    if (code === undefined) {
      code = this.texts.length;
      this.texts.push(text);
      this.codes.set(text, code);
    }
    this.lastText = text;
    return (this.lastCode = code);
  }

  /** An empty slot takes one number, and a stack two. */
  private stacks(stacks: readonly (ItemStack | null)[]): void {
    this.whole[this.wholeAt++] = stacks.length;
    for (const stack of stacks)
      if (stack) {
        this.whole[this.wholeAt++] = this.code(stack.item);
        this.whole[this.wholeAt++] = stack.quantity;
      } else this.whole[this.wholeAt++] = 0;
  }

  private water(batches: readonly WaterBatch[]): void {
    this.whole[this.wholeAt++] = batches.length;
    for (const { source, volume, quality } of batches) {
      this.whole[this.wholeAt++] = this.code(source);
      this.exact[this.exactAt++] = volume;
      this.exact[this.exactAt++] = quality;
    }
  }

  /** Move to a machine's place in the numbers, or to a new one if it has outgrown it. */
  private seek(node: number, { input, output, job, random, utility }: MachineData): void {
    const batches = utility ? utility.water.length + utility.clean.length : 0;
    const stacks =
      input.slots.length +
      output.slots.length +
      (job ? job.inputs.length + job.outputs.length : JOB_STACKS);
    const whole = 20 + 2 * stacks + random.sequence.length + batches;
    const exact = (utility ? 13 : 6) + 2 * batches;
    if (whole > this.wholeRoom[node]) {
      this.wholeStart[node] = this.wholeEnd;
      this.wholeRoom[node] = whole;
      this.wholeEnd += whole;
      if (this.wholeEnd > this.whole.length) {
        const next = new Int32Array(this.wholeEnd * 2);
        next.set(this.whole);
        this.whole = next;
      }
    }
    if (exact > this.exactRoom[node]) {
      this.exactStart[node] = this.exactEnd;
      this.exactRoom[node] = exact;
      this.exactEnd += exact;
      if (this.exactEnd > this.exact.length) {
        const next = new Float64Array(this.exactEnd * 2);
        next.set(this.exact);
        this.exact = next;
      }
    }
    this.wholeAt = this.wholeStart[node];
    this.exactAt = this.exactStart[node];
  }

  private write(node: number): void {
    const machine = this.machines[node];
    this.seek(node, machine);
    const { utility, job, random, emissions } = machine;
    this.whole[this.wholeAt++] =
      (machine.enabled ? ENABLED : 0) |
      (emissions === undefined ? 0 : EMISSIONS) |
      (utility ? UTILITY : 0) |
      (job ? JOB : 0) |
      (job?.outputCommitted ? COMMITTED : 0) |
      (job?.flow === undefined ? 0 : FLOW);
    this.whole[this.wholeAt++] = STATUSES.indexOf(machine.status);
    this.whole[this.wholeAt++] = this.code(machine.recipe);
    this.whole[this.wholeAt++] = this.code(machine.deposit);
    this.stacks(machine.input.slots);
    this.stacks(machine.output.slots);
    this.whole[this.wholeAt++] = random.cursor;
    this.whole[this.wholeAt++] = random.sequence.length;
    for (const outcome of random.sequence) this.whole[this.wholeAt++] = outcome;
    this.exact[this.exactAt++] = random.state;
    this.exact[this.exactAt++] = machine.requested;
    this.exact[this.exactAt++] = machine.allocated;
    if (job) this.job(job);
    if (emissions !== undefined) this.exact[this.exactAt++] = emissions;
    if (utility) this.utility(utility);
  }

  private job({ recipe, inputs, outputs, remaining, flow }: FactoryJob): void {
    this.whole[this.wholeAt++] = this.code(recipe);
    this.stacks(inputs);
    this.stacks(outputs);
    this.exact[this.exactAt++] = remaining;
    if (flow !== undefined) this.exact[this.exactAt++] = flow;
  }

  private utility(utility: UtilityData): void {
    this.whole[this.wholeAt++] = this.code(utility.source);
    this.whole[this.wholeAt++] = utility.overflow ? DIRECTIONS.indexOf(utility.overflow) : -1;
    this.whole[this.wholeAt++] = PHASES.indexOf(utility.phase);
    this.water(utility.water);
    this.water(utility.clean);
    this.exact[this.exactAt++] = utility.charge;
    this.exact[this.exactAt++] = utility.fuelEnergy;
    this.exact[this.exactAt++] = utility.transition;
    this.exact[this.exactAt++] = utility.hold;
    this.exact[this.exactAt++] = utility.positive;
    this.exact[this.exactAt++] = utility.negative;
    this.exact[this.exactAt++] = utility.generated;
  }
}

/** Reads machine records back, in building ID order. */
export class MachineReader {
  private wholeAt = 0;
  private exactAt = 0;
  private node = 0;

  public constructor(private readonly machines: SavedMachines) {}

  private get whole(): number {
    return this.machines.whole[this.wholeAt++];
  }

  private get exact(): number {
    return this.machines.exact[this.exactAt++];
  }

  private get text(): string | null {
    return this.machines.texts[this.whole];
  }

  private slots(): InventoryData['slots'] {
    return Array.from({ length: this.whole }, () => {
      const item = this.text;
      return item === null ? null : { item, quantity: this.whole };
    });
  }

  private water(): WaterBatch[] {
    return Array.from({ length: this.whole }, () => ({
      source: this.text!,
      volume: this.exact,
      quality: this.exact,
    }));
  }

  /** Whether every machine has been read. */
  public get done(): boolean {
    return this.node === this.machines.wholeStart.length;
  }

  public next(): MachineData {
    this.wholeAt = this.machines.wholeStart[this.node];
    this.exactAt = this.machines.exactStart[this.node++];
    const flags = this.whole;
    const status = STATUSES[this.whole];
    const recipe = this.text;
    const deposit = this.text;
    const input = { slots: this.slots() };
    const output = { slots: this.slots() };
    const cursor = this.whole;
    const sequence = Array.from({ length: this.whole }, () => this.whole);
    const random = { state: this.exact, sequence, cursor };
    const requested = this.exact;
    const allocated = this.exact;
    const job = flags & JOB ? this.job(flags) : null;
    const emissions = flags & EMISSIONS ? { emissions: this.exact } : {};
    return {
      ...(flags & UTILITY ? { utility: this.utility() } : {}),
      enabled: (flags & ENABLED) !== 0,
      recipe,
      deposit,
      input,
      output,
      job,
      random,
      requested,
      allocated,
      ...emissions,
      status,
    };
  }

  private job(flags: number): FactoryJob {
    const recipe = this.text!;
    const inputs = this.slots() as ItemStack[];
    const outputs = this.slots() as ItemStack[];
    return {
      recipe,
      remaining: this.exact,
      inputs,
      outputs,
      outputCommitted: (flags & COMMITTED) !== 0,
      ...(flags & FLOW ? { flow: this.exact } : {}),
    };
  }

  private utility(): UtilityData {
    const source = this.text;
    const overflow = DIRECTIONS[this.whole] ?? null;
    const phase = PHASES[this.whole];
    return {
      water: this.water(),
      clean: this.water(),
      source,
      overflow,
      phase,
      charge: this.exact,
      fuelEnergy: this.exact,
      transition: this.exact,
      hold: this.exact,
      positive: this.exact,
      negative: this.exact,
      generated: this.exact,
    };
  }
}
