import type {
  FactoryJob,
  FactorySummary,
  MachineData,
  MachineKind,
  OpeningMachineSummary,
} from '@contracts/factory';
import { isExtractor } from '@contracts/factory';
import type { ItemStack } from '@contracts/simulation';
import type { FactoryContext } from './factory';
import type { SimulationEntity } from './opening-context';

/**
 * What the tutorial needs to know about the first extractor, belt and recycler: whether scrap that
 * was extracted really travelled by belt and was recycled. It changes nothing in the factory.
 */
export class FirstScrapLine {
  private extractedScrap = false;
  private collectedExtractorOutput = false;
  private deliveredScrap = false;
  private recycledDeliveredScrap = false;
  private collectedRecyclerOutput = false;
  private extractor?: SimulationEntity;
  private recycler?: SimulationEntity;
  /** Conveyor feeds by target, for tracing a recycler back to its extractor. */
  private upstream?: { connections: unknown; feeds: Map<string, string[]> };
  private readonly deliveredBySource = new WeakMap<MachineData, Map<string, number>>();
  private readonly recyclerJobSources = new WeakMap<FactoryJob, readonly string[]>();

  public constructor(
    private readonly context: FactoryContext,
    private readonly sync: (entity: SimulationEntity) => void,
  ) {}

  /** The tutorial follows the first scrap extractor and the first recycler. */
  public follow(machines: readonly SimulationEntity[]): void {
    this.extractor = machines.find(
      (entity) =>
        isExtractor(entity.building!.buildingId) &&
        this.context.get(entity.machine!.deposit!)?.deposit?.kind === 'scrap',
    );
    this.recycler = machines.find((entity) => entity.building!.buildingId === 'recycler');
  }

  public extracted(item: string): void {
    if (item === 'scrap') this.extractedScrap = true;
  }

  /** A belt brought scrap from an extractor into a recycler. */
  public delivered(recycler: MachineData, source: string): void {
    this.extractedScrap = this.deliveredScrap = true;
    if (this.recycledDeliveredScrap) return;
    const amounts = this.deliveredBySource.get(recycler) ?? new Map<string, number>();
    amounts.set(source, (amounts.get(source) ?? 0) + 1);
    this.deliveredBySource.set(recycler, amounts);
  }

  /** The player took finished items out of a machine. */
  public collected(kind: MachineKind, items: readonly ItemStack[]): void {
    if (isExtractor(kind) && items.some(({ item }) => item === 'scrap'))
      this.collectedExtractorOutput = true;
    if (kind === 'recycler' && this.recycledDeliveredScrap) this.collectedRecyclerOutput = true;
  }

  /** Scrap left a recycler's input, by hand or into a job. */
  public withdrawn(recycler: MachineData, count: number): void {
    const amounts = this.deliveredBySource.get(recycler);
    for (const [origin, amount] of amounts ?? []) {
      // Slots merge identical items. Keep only the quantity guaranteed to remain.
      if (amount <= count) amounts!.delete(origin);
      else amounts!.set(origin, amount - count);
    }
  }

  /** A recycler took `used` scrap for a job and left `leftover` in its input. */
  public recycling(recycler: MachineData, job: FactoryJob, used: number, leftover: number): void {
    if (this.recycledDeliveredScrap) return;
    const provenSources = [...(this.deliveredBySource.get(recycler) ?? [])]
      .filter(([, amount]) => amount > leftover)
      .map(([source]) => source);
    if (provenSources.length) this.recyclerJobSources.set(job, provenSources);
    this.withdrawn(recycler, used);
  }

  public finished(machine: string, job: FactoryJob): void {
    if (this.connectedExtractor(machine, this.recyclerJobSources.get(job) ?? []))
      this.recycledDeliveredScrap = true;
  }

  public evidence(): FactorySummary['opening'] {
    return {
      extractedScrap: this.extractedScrap,
      collectedExtractorOutput: this.collectedExtractorOutput,
      deliveredScrap: this.deliveredScrap,
      recycledDeliveredScrap: this.recycledDeliveredScrap,
      collectedRecyclerOutput: this.collectedRecyclerOutput,
      resumedWorkingLine: this.resumedWorkingLine(),
      extractor: this.machine(this.extractor),
      recycler: this.machine(this.recycler),
    };
  }

  private machine(entity: SimulationEntity | undefined): OpeningMachineSummary | null {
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

  private conveyorFeeds(): ReadonlyMap<string, readonly string[]> {
    // Transport replaces this list whenever a route changes.
    const connections = this.context.resources.factory!.transport?.connections ?? [];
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
}
