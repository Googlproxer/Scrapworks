import type { ListChanges } from '@contracts/list-changes';
import type { SimulationEntity } from './opening-context';

/** Whether two records of plain values are equal. */
function sameValues<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** Remembers which records a list last published, and reports how it differs now. */
export class ListTracker<T extends { readonly id: string }> {
  private source?: unknown;
  private sent = new Map<string, T>();

  public constructor(private readonly same: (a: T, b: T) => boolean = sameValues) {}

  /** The list is read again only when its source is a different object. */
  public changes(
    source: unknown,
    read: () => Iterable<T>,
    full: boolean,
  ): ListChanges<T> | undefined {
    if (!full && source === this.source) return undefined;
    this.source = source;
    const previous = this.sent;
    this.sent = new Map();
    const set: T[] = [];
    for (const record of read()) {
      const old = full ? undefined : previous.get(record.id);
      const same = !!old && this.same(old, record);
      this.sent.set(record.id, same ? old : record);
      if (!same) set.push(record);
    }
    if (full) return { full, set, removed: [] };
    const removed = [...previous.keys()].filter((id) => !this.sent.has(id));
    return set.length || removed.length ? { full, set, removed } : undefined;
  }
}

/** Every entity is looked at within this many publications, one second at normal speed. */
const SWEEP_PUBLICATIONS = 20;
/** Smaller populations are looked at in full every time. */
const SWEEP_MINIMUM = 4096;

/** Follows which buildings need attention, visiting a share of a large factory at a time. */
export class AttentionTracker<Status extends string> {
  private entities: readonly SimulationEntity[] = [];
  private readonly sent = new Map<string, Status>();
  /** Whether each entity is in `sent`, which spares looking up the many that never are. */
  private listed = new Uint8Array(0);
  private next = 0;

  public changes<T extends { readonly id: string }>(
    entities: readonly SimulationEntity[],
    status: (node: number) => Status | undefined,
    record: (entity: SimulationEntity, status: Status) => T,
    full: boolean,
  ): ListChanges<T> | undefined {
    const set: T[] = [];
    const removed: string[] = [];
    if (full) this.sent.clear();
    const relaid = full || entities !== this.entities;
    if (relaid) {
      this.entities = entities;
      this.listed = new Uint8Array(entities.length);
      this.next = 0;
      const missing = new Set(this.sent.keys());
      if (missing.size)
        entities.forEach(({ id }, node) => {
          if (missing.delete(id)) this.listed[node] = 1;
        });
      for (const id of missing) {
        this.sent.delete(id);
        removed.push(id);
      }
    }
    const share = Math.max(SWEEP_MINIMUM, Math.ceil(entities.length / SWEEP_PUBLICATIONS));
    const count = relaid ? entities.length : Math.min(entities.length, share);
    for (let visit = 0; visit < count; visit++) {
      const node = this.next;
      this.next = (node + 1) % entities.length;
      const now = status(node);
      if (now === undefined && !this.listed[node]) continue;
      const entity = entities[node];
      if (now === undefined) {
        this.sent.delete(entity.id);
        removed.push(entity.id);
      } else if (this.sent.get(entity.id) !== now) {
        this.sent.set(entity.id, now);
        set.push(record(entity, now));
      }
      this.listed[node] = +(now !== undefined);
    }
    return full || set.length || removed.length ? { full, set, removed } : undefined;
  }
}
