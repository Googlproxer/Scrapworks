import type { FactorySummary, FactoryUpdate } from '@contracts/factory';
import type { ListChanges } from '@contracts/list-changes';

/** One published list. It stays the same array until something in it changes. */
class CachedList<T extends { readonly id: string }> {
  private readonly records = new Map<string, T>();
  private values: readonly T[] = [];

  public apply(changes: ListChanges<T> | undefined): readonly T[] {
    if (!changes) return this.values;
    if (changes.full) this.records.clear();
    for (const id of changes.removed) this.records.delete(id);
    for (const record of changes.set) this.records.set(record.id, record);
    this.values = Array.from(this.records.values());
    return this.values;
  }

  public get(id: string): T | undefined {
    return this.records.get(id);
  }
}

type Changed<Key extends keyof FactoryUpdate['changes']> =
  NonNullable<FactoryUpdate['changes'][Key]> extends ListChanges<infer T> ? T : never;

/** Rebuilds the factory summary on the main thread from what each publication says has changed. */
export class FactoryCache {
  private readonly wires = new CachedList<Changed<'wires'>>();
  private readonly members = new CachedList<Changed<'members'>>();
  private readonly alerts = new CachedList<Changed<'alerts'>>();
  private readonly pipes = new CachedList<Changed<'pipes'>>();
  private readonly overflows = new CachedList<Changed<'overflows'>>();
  private readonly gardens = new CachedList<Changed<'gardens'>>();
  private readonly routes = new CachedList<Changed<'routes'>>();
  private readonly belts = new CachedList<Changed<'belts'>>();
  private readonly jams = new CachedList<Changed<'jams'>>();
  private directions: Record<string, Changed<'overflows'>['direction']> = {};
  private transport?: FactorySummary['transport'];

  public apply({ totals, changes }: FactoryUpdate): FactorySummary {
    // An inline session shares these objects with the simulation. The lists hold detached records.
    const { environment, networks, ...rest } = structuredClone(totals);
    this.members.apply(changes.members);
    if (changes.overflows)
      this.directions = Object.fromEntries(
        this.overflows.apply(changes.overflows).map(({ id, direction }) => [id, direction]),
      );
    if (!this.transport || changes.routes || changes.belts || changes.jams)
      this.transport = {
        connections: this.routes.apply(changes.routes),
        segments: this.belts.apply(changes.belts),
        jams: this.jams.apply(changes.jams),
      };
    return {
      ...rest,
      environment: {
        ...environment,
        connections: this.pipes.apply(changes.pipes),
        junctionOverflows: this.directions,
        gardens: this.gardens.apply(changes.gardens),
      },
      transport: this.transport,
      networks: networks.map((network) => {
        const { members = [], sources = {} } = this.members.get(network.id) ?? {};
        return { ...network, members, sources };
      }),
      alerts: this.alerts.apply(changes.alerts),
      connections: this.wires.apply(changes.wires),
    };
  }
}
