import type { FactorySummary, FactoryUpdate } from '../../src/contracts/factory.ts';
import type { ListChanges } from '../../src/contracts/list-changes.ts';

export interface FactoryMergeScope {
  mergeFactory(update: FactoryUpdate): FactorySummary;
}

/**
 * Lets a worker probe see the whole factory, because each message holds only what changed. Runs
 * inside the worker, so it cannot use anything from outside its own body.
 */
export function installFactoryMerge(): void {
  type Changes = FactoryUpdate['changes'];
  const lists: Record<string, Map<string, unknown>> = {};

  const merge = <Key extends keyof Changes>(key: Key, changes: Changes) => {
    type Item = NonNullable<Changes[Key]> extends ListChanges<infer T> ? T : never;
    const list = (lists[key] ??= new Map()) as Map<string, Item>;
    const change = changes[key] as ListChanges<Item & { id: string }> | undefined;
    if (change?.full) list.clear();
    for (const id of change?.removed ?? []) list.delete(id);
    for (const record of change?.set ?? []) list.set(record.id, record);
    return list;
  };

  (globalThis as unknown as FactoryMergeScope).mergeFactory = ({ totals, changes }) => {
    const members = merge('members', changes);
    return {
      ...totals,
      environment: {
        ...totals.environment,
        connections: [...merge('pipes', changes).values()],
        junctionOverflows: Object.fromEntries(
          [...merge('overflows', changes).values()].map(({ id, direction }) => [id, direction]),
        ),
        gardens: [...merge('gardens', changes).values()],
      },
      transport: {
        connections: [...merge('routes', changes).values()],
        segments: [...merge('belts', changes).values()],
        jams: [...merge('jams', changes).values()],
      },
      networks: totals.networks.map((network) => ({
        members: [],
        sources: {},
        ...members.get(network.id),
        ...network,
      })),
      alerts: [...merge('alerts', changes).values()],
      connections: [...merge('wires', changes).values()],
    };
  };
}
