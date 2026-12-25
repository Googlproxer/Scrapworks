import { MACHINES } from '@content/factory';
import { isUtilityKind } from '@content/environment';
import type { MachineData, MachineKind, PowerConnection } from '@contracts/factory';
import type { SavedMachines } from '@contracts/save-frame';
import { MachineCopies, type RunningMachines } from './machine-copy';
import type { SimulationEntity } from './opening-context';
import { powerNetworks, type PowerNetwork } from './power-network';

/**
 * Clocks count in this fraction of a second. Adding and subtracting such times is exact, so a
 * job reloaded from a save ends exactly as it would have without the save.
 */
const CLOCK_STEP = 2 ** -32;
/** Rounding stays far below this, even over the longest job. */
const DONE_SECONDS = 1e-6;

const clockTime = (seconds: number) => Math.round(seconds / CLOCK_STEP) * CLOCK_STEP;

/**
 * Decides which machines need a visit each tick, for one fixed set of machines and cables.
 * A job in progress is only an end time on its network's work clock, so a shortage slows every
 * job on the network at once. A machine that waits for stock sleeps until its stock changes.
 *
 * Between `run` and the job's end, a machine's record is out of date until `sync`.
 */
export class MachineSchedule implements RunningMachines {
  public readonly networks: readonly PowerNetwork[];
  /** Laboratories and water machines depend on shared state, so they are visited every tick. */
  public readonly polled: readonly number[];
  /** Coal in a smelter pollutes a little every tick, so running ones are visited as well. */
  public readonly smelters: readonly number[];
  private readonly nodes = new Map<string, number>();
  private readonly networkOf: readonly (PowerNetwork | undefined)[];
  private readonly running: Uint8Array;
  private readonly end: Float64Array;
  private readonly flow: Float64Array;
  private readonly queued: Uint8Array;
  private awake: number[];
  private readonly copies: MachineCopies;

  /** Entities are every machine, in ID order. All of them start awake. */
  public constructor(
    public readonly entities: readonly SimulationEntity[],
    connections: readonly PowerConnection[],
  ) {
    const size = entities.length;
    entities.forEach((entity, node) => this.nodes.set(entity.id, node));
    this.networkOf = powerNetworks(entities, connections);
    this.networks = [...new Set(this.networkOf)].filter((network) => network !== undefined);
    this.running = new Uint8Array(size);
    this.end = new Float64Array(size);
    this.flow = new Float64Array(size);
    const polled = entities.map(({ building }) => {
      const kind = building!.buildingId as MachineKind;
      return (
        kind === 'laboratory' ||
        // A canning station works in jobs, like a fabricator.
        (isUtilityKind(kind) && kind !== 'canning-station' && MACHINES[kind].watts > 0)
      );
    });
    this.polled = [...entities.keys()].filter((node) => polled[node]);
    this.smelters = [...entities.keys()].filter((node) => {
      const kind = entities[node].building!.buildingId;
      return kind === 'coal-smelter' || kind === 'smelter';
    });
    this.awake = [...entities.keys()].filter((node) => !polled[node]);
    // Polled machines count as queued for good, so waking one never lists it twice.
    this.queued = new Uint8Array(size).fill(1);
    const smelters = new Set(this.smelters);
    this.copies = new MachineCopies(
      entities.map(({ machine }) => machine!),
      [...entities.keys()].filter(
        (node) => polled[node] || smelters.has(node) || !!entities[node].machine!.utility,
      ),
    );
  }

  public network(node: number): PowerNetwork {
    return this.networkOf[node]!;
  }

  public networkOfEntity(entity: SimulationEntity): PowerNetwork | undefined {
    const node = this.nodes.get(entity.id);
    return node === undefined ? undefined : this.networkOf[node];
  }

  /** Visit a machine in the next step. One with a job in progress keeps working instead. */
  public wake(id: string): void {
    const node = this.nodes.get(id);
    if (node !== undefined) this.wakeNode(node);
  }

  public wakeNode(node: number): void {
    this.copies.change(node);
    if (this.queued[node] || this.running[node]) return;
    this.queued[node] = 1;
    this.awake.push(node);
  }

  /** The machines to visit this tick, in ID order. */
  public takeAwake(): readonly number[] {
    const nodes = this.awake.sort((a, b) => a - b);
    this.awake = [];
    for (const node of nodes) {
      this.queued[node] = 0;
      this.copies.change(node);
    }
    return nodes;
  }

  /** Let a machine's current job proceed on the work clock, starting with this tick. */
  public run(node: number): void {
    const { machine, building } = this.entities[node];
    const job = machine!.job!;
    const network = this.network(node);
    this.running[node] = 1;
    this.flow[node] = job.flow ?? 1;
    this.end[node] = network.clock + clockTime(job.remaining / this.flow[node]);
    network.runningWatts += MACHINES[building!.buildingId as MachineKind].watts;
    network.queue.add(node, this.end[node]);
  }

  private stop(node: number): void {
    this.running[node] = 0;
    this.network(node).runningWatts -= this.watts(node);
  }

  public watts(node: number): number {
    return MACHINES[this.entities[node].building!.buildingId as MachineKind].watts;
  }

  /** Bring a record up to date and hand it back, for a command that may change the machine. */
  public interrupt(id: string): void {
    const node = this.nodes.get(id);
    if (node === undefined) return;
    if (this.running[node]) {
      this.write(node);
      this.stop(node);
    }
    this.wakeNode(node);
  }

  /** Seconds of work this tick's supply will do on the machine's job. */
  public work(node: number, delta: number): number {
    if (!this.running[node]) return 0;
    const network = this.network(node);
    const left = this.end[node] - network.clock;
    const share = clockTime(delta * network.fraction);
    return (left - share < DONE_SECONDS ? left : share) * this.flow[node];
  }

  /** Advance every work clock and return the machines whose jobs finished, in ID order. */
  public advance(delta: number): readonly number[] {
    const finished: number[] = [];
    for (const network of this.networks) {
      const { queue } = network;
      const share = delta * network.fraction;
      if (!queue.size || !share) continue;
      const before = network.clock;
      network.clock += clockTime(share);
      network.drawn += network.runningWatts * share;
      while (queue.size) {
        const node = queue.next;
        const end = queue.nextEnd;
        // An interrupted job leaves its old entry behind, sometimes as an exact duplicate.
        const current = this.running[node] && this.end[node] === end;
        if (current && end - network.clock >= DONE_SECONDS) break;
        queue.removeNext();
        if (!current) continue;
        // The last tick of a job only draws power for the work that was left.
        network.drawn += this.watts(node) * (end - before - share);
        this.finish(node);
        finished.push(node);
      }
    }
    return finished.sort((a, b) => a - b);
  }

  private finish(node: number): void {
    this.write(node);
    this.stop(node);
    this.entities[node].machine!.job!.remaining = 0;
    this.wakeNode(node);
  }

  public status(node: number): MachineData['status'] {
    if (!this.running[node]) return this.entities[node].machine!.status;
    if (!this.network(node).fraction) return 'no-power';
    return this.flow[node] < 1 ? 'restricted' : 'working';
  }

  private write(node: number): void {
    const machine = this.entities[node].machine!;
    machine.status = this.status(node);
    machine.requested = this.watts(node);
    machine.allocated = this.allocated(node);
    machine.job!.remaining = this.remaining(node);
  }

  public allocated(node: number): number {
    return this.watts(node) * this.network(node).fraction;
  }

  public remaining(node: number): number {
    return Math.max(0, (this.end[node] - this.network(node).clock) * this.flow[node]);
  }

  /** Bring one machine's record up to date before it is read. */
  public sync(id: string): void {
    const node = this.nodes.get(id);
    if (node !== undefined) this.syncNode(node);
  }

  public syncNode(node: number): void {
    if (this.running[node]) this.write(node);
  }

  public isRunning(node: number): boolean {
    return this.running[node] !== 0;
  }

  /** Copy some of the machines that changed, so that less is left for the next save. */
  public prepareCopy(): void {
    this.copies.advance();
  }

  /** Every machine as it is now. */
  public copy(): SavedMachines {
    return this.copies.copy(this);
  }

  public syncAll(): void {
    for (let node = 0; node < this.entities.length; node++)
      if (this.running[node]) this.write(node);
  }
}
