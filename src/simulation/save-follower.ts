import type { SavedList, SaveFollow, SaveFrame } from '@contracts/save-frame';
import type { EntityData } from '@contracts/simulation';
import { packData } from '@core/packed-data';
import type { SimulationEntity } from './opening-context';

/** The least that is sent each tick, about a millisecond of work. */
const MINIMUM_SHARE = 512;
/** Larger factories are sent within this many ticks, one minute at normal speed. */
const FOLLOW_TICKS = 1200;
/** Passing over a connection that was already sent takes this much less work than sending one. */
const KNOWN_PER_NEW = 8;

/** A building's lasting record. Its machine, or the items on it, are copied for each save. */
export type FollowedBuilding = readonly [number: number, machine: boolean, record: EntityData];

export interface FollowedParts {
  readonly buildings: readonly FollowedBuilding[];
  readonly lists: Readonly<Record<SavedList, readonly (readonly [number, object])[]>>;
}

interface SentBuilding {
  readonly number: number;
  building: unknown;
  turn: unknown;
  filters: unknown;
}

/** Sends the members of one list that are new. Its records are replaced, never edited, when they change. */
class ListFollower {
  private numbers = new Map<object, number>();
  private serial = 0;
  private list: readonly object[] = [];
  /** The number of each record in the list, until it is sent. */
  private order?: Int32Array = new Int32Array();
  private next = 0;

  /** `lasting` leaves out what changes between saves. */
  public constructor(private readonly lasting: (record: object) => object) {}

  /** New records, up to a limit. A new list mostly holds records already sent, which cost less. */
  public take(list: readonly object[], limit: number): (readonly [number, object])[] {
    if (list !== this.list) {
      this.list = list;
      this.order = new Int32Array(list.length);
      this.next = 0;
    }
    const taken: (readonly [number, object])[] = [];
    const end = Math.min(list.length, this.next + limit * KNOWN_PER_NEW);
    for (; this.next < end && taken.length < limit; this.next++) {
      const record = list[this.next];
      let number = this.numbers.get(record);
      if (number === undefined) {
        number = ++this.serial;
        this.numbers.set(record, number);
        taken.push([number, this.lasting(record)]);
      }
      this.order![this.next] = number;
    }
    return taken;
  }

  /** The numbers in the list, once everything in it has been taken, if they were not sent yet. */
  public takeOrder(): Int32Array | undefined {
    const { order, list } = this;
    this.order = undefined;
    if (order && this.numbers.size > 2 * list.length + MINIMUM_SHARE)
      this.numbers = new Map(list.map((record, at) => [record, order[at]]));
    return order;
  }
}

/** Buildings that were added, removed or set differently since the follower last looked. */
export class BuildingChanges {
  public readonly changed = new Set<SimulationEntity>();
  public readonly removed = new Set<SimulationEntity>();

  public change(entity: SimulationEntity): void {
    this.changed.add(entity);
  }

  public remove(entity: SimulationEntity): void {
    this.changed.delete(entity);
    this.removed.add(entity);
  }
}

export interface FollowedWorld {
  /** Every building, in any order. */
  readonly buildings: readonly SimulationEntity[];
  readonly changes: BuildingChanges;
  readonly lists: Readonly<Record<SavedList, readonly object[]>>;
}

/**
 * Keeps the save worker's copy of the lasting parts of the world up to date. Changes are sent as
 * they are reported. The rest is sent a little each tick, which goes round for as long as the game
 * runs, so that a change nobody reported is still sent within a minute.
 */
export class SaveFollower {
  private readonly sent = new Map<SimulationEntity, SentBuilding>();
  private readonly lists: Record<SavedList, ListFollower> = {
    routes: new ListFollower((record) => {
      const { id, from, output, to, input } = record as Record<string, unknown>;
      return { id, from, output, to, input };
    }),
    cables: new ListFollower((record) => record),
    pipes: new ListFollower((record) => record),
  };
  private serial = 0;
  private next = 0;
  /** Numbers of buildings that have gone, until the next save. */
  private removed: number[] = [];

  private take(entity: SimulationEntity): FollowedBuilding | undefined {
    const { id, kind, transform, building, transport } = entity;
    let sent = this.sent.get(entity);
    if (!sent) {
      sent = { number: ++this.serial, building: null, turn: null, filters: null };
      this.sent.set(entity, sent);
    }
    if (
      sent.building === building &&
      sent.turn === transport?.turn &&
      sent.filters === transport?.filters
    )
      return undefined;
    sent.building = building;
    sent.turn = transport?.turn;
    sent.filters = transport?.filters;
    return [
      sent.number,
      !!entity.machine,
      {
        id,
        kind,
        ...(transform ? { transform } : {}),
        building,
        ...(transport
          ? {
              transport: {
                turn: transport.turn,
                filters: transport.filters,
                units: [],
                status: 'idle',
              },
            }
          : {}),
      },
    ];
  }

  private parts(world: FollowedWorld, limit: number): Omit<FollowedParts, 'buildings'>['lists'] {
    return {
      routes: this.lists.routes.take(world.lists.routes, limit),
      cables: this.lists.cables.take(world.lists.cables, limit),
      pipes: this.lists.pipes.take(world.lists.pipes, limit),
    };
  }

  private remove(entity: SimulationEntity): void {
    const sent = this.sent.get(entity);
    if (!sent) return;
    this.sent.delete(entity);
    this.removed.push(sent.number);
  }

  /** What was reported since the last look. */
  private reported({ changes }: FollowedWorld): FollowedBuilding[] {
    const buildings: FollowedBuilding[] = [];
    for (const entity of changes.removed) this.remove(entity);
    for (const entity of changes.changed) {
      const taken = this.take(entity);
      if (taken) buildings.push(taken);
    }
    changes.removed.clear();
    changes.changed.clear();
    return buildings;
  }

  /** The next share of what the save worker does not have, if any. */
  public advance(world: FollowedWorld): SaveFollow | undefined {
    const total = world.buildings.length;
    const share = Math.max(MINIMUM_SHARE, Math.ceil(total / FOLLOW_TICKS));
    const buildings = this.reported(world);
    for (let visit = Math.min(share, total); visit > 0; visit--) {
      if (this.next >= total) this.next = 0;
      const taken = this.take(world.buildings[this.next++]);
      if (taken) buildings.push(taken);
    }
    const lists = this.parts(world, share);
    if (!buildings.length && !Object.values(lists).some((list) => list.length)) return undefined;
    return packData({ buildings, lists } satisfies FollowedParts);
  }

  /** Everything left to send, and what has gone, so that the save worker matches the world. */
  public finish(world: FollowedWorld): Pick<SaveFrame, 'follow' | 'removed' | 'order'> {
    const buildings = this.reported(world);
    // Soon after loading, some have not been sent yet.
    if (this.sent.size !== world.buildings.length) {
      const present = new Set(world.buildings);
      for (const entity of this.sent.keys()) if (!present.has(entity)) this.remove(entity);
      for (const entity of present) {
        const taken = this.take(entity);
        if (taken) buildings.push(taken);
      }
    }
    const { removed } = this;
    this.removed = [];
    const lists = this.parts(world, Infinity);
    const order: Partial<Record<SavedList, Int32Array>> = {};
    for (const name of ['routes', 'cables', 'pipes'] as const) {
      const numbers = this.lists[name].takeOrder();
      if (numbers) order[name] = numbers;
    }
    return { follow: packData({ buildings, lists } satisfies FollowedParts), removed, order };
  }
}
