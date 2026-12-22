import type { ListChanges } from '@contracts/list-changes';
import type { BeltView } from '@contracts/transport';
import type { WorldPosition } from '@contracts/world';
import type { BeltNetwork } from './belt-network';
import type { SimulationEntity } from './opening-context';

const CHUNK_METRES = 16;
/** Belts are published within about 100 m. Beyond that an item is a few pixels at most. */
const CHUNK_RADIUS = 7;

const chunkAt = (metres: number) => Math.floor(metres / CHUNK_METRES);

/** Joins two chunk coordinates into one number, for maps up to 500 km across. */
const chunkKey = (x: number, z: number) => (x + 0x4000) * 0x8000 + z + 0x4000;

interface NearBelt {
  readonly id: string;
  readonly node: number;
  revision: number;
  record?: BeltView;
}

export interface BeltSource {
  /** Every building on a material route. Positions in this list are the network's nodes. */
  readonly entities: readonly SimulationEntity[];
  /** Absent before the first step after a load or a change of layout. */
  readonly network?: BeltNetwork;
  readonly tick: number;
  readonly read: (node: number) => BeltView;
}

const sameBelt = (a: BeltView, b: BeltView): boolean =>
  a.turn === b.turn &&
  a.status === b.status &&
  a.filters.length === b.filters.length &&
  a.filters.every((filter, lane) => filter === b.filters[lane]) &&
  a.units.length === b.units.length &&
  a.units.every((unit, at) => {
    const other = b.units[at];
    return (
      unit.item === other.item &&
      unit.lane === other.lane &&
      unit.entry === other.entry &&
      unit.arrives === other.arrives
    );
  });

/** Publishes the belts and sorters near the player when what they hold or their state changes. */
export class BeltWindow {
  private entities?: readonly SimulationEntity[];
  private network?: BeltNetwork;
  /** The tick at which the network's own clock read zero. */
  private epoch = 0;
  private readonly chunks = new Map<number, number[]>();
  private centre?: number;
  private near: readonly NearBelt[] = [];

  public changes(
    source: BeltSource,
    position: WorldPosition,
    full: boolean,
  ): ListChanges<BeltView> | undefined {
    const { entities, network, tick } = source;
    const removed: string[] = [];
    const relaid = entities !== this.entities;
    const x = chunkAt(position.x);
    const z = chunkAt(position.z);
    if (relaid) this.index(entities);
    if (relaid || chunkKey(x, z) !== this.centre) removed.push(...this.select(entities, x, z));

    const epoch = network ? tick - network.clock : 0;
    // Revisions only compare within one network. Otherwise compare the records themselves.
    const comparable = !full && !!network && network === this.network && epoch === this.epoch;
    this.network = network;
    this.epoch = epoch;

    const set: BeltView[] = [];
    for (const belt of this.near) {
      const revision = network?.revision(belt.node) ?? 0;
      if (
        comparable &&
        belt.record &&
        belt.revision === revision &&
        belt.record.status === network.status(belt.node)
      )
        continue;
      belt.revision = revision;
      const record = source.read(belt.node);
      if (!full && belt.record && sameBelt(belt.record, record)) continue;
      belt.record = record;
      set.push(record);
    }
    if (full) return { full, set, removed: [] };
    return set.length || removed.length ? { full, set, removed } : undefined;
  }

  private index(entities: readonly SimulationEntity[]): void {
    this.entities = entities;
    this.chunks.clear();
    entities.forEach(({ transport, building }, node) => {
      if (!transport) return;
      const { x, z } = building!.position;
      const key = chunkKey(chunkAt(x), chunkAt(z));
      const chunk = this.chunks.get(key);
      if (chunk) chunk.push(node);
      else this.chunks.set(key, [node]);
    });
  }

  /** Choose the belts to publish, and return those that no longer are. */
  private select(entities: readonly SimulationEntity[], x: number, z: number): string[] {
    this.centre = chunkKey(x, z);
    const previous = new Map(this.near.map((belt) => [belt.id, belt]));
    const near: NearBelt[] = [];
    for (let dx = -CHUNK_RADIUS; dx <= CHUNK_RADIUS; dx++)
      for (let dz = -CHUNK_RADIUS; dz <= CHUNK_RADIUS; dz++) {
        if (Math.hypot(dx, dz) > CHUNK_RADIUS) continue;
        for (const node of this.chunks.get(chunkKey(x + dx, z + dz)) ?? []) {
          const { id } = entities[node];
          const old = previous.get(id);
          previous.delete(id);
          near.push({ id, node, revision: old?.revision ?? 0, record: old?.record });
        }
      }
    this.near = near;
    return [...previous.keys()];
  }
}
