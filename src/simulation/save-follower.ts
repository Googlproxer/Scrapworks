import type { SavedList, SaveFollow, SaveFrame } from '@contracts/save-frame';
import type { EnvironmentResources } from '@contracts/environment';
import type { EntityData, WorldResources } from '@contracts/simulation';
import { packData } from '@core/packed-data';
import type { SimulationEntity } from './opening-context';

/** The least that is sent each tick, about a millisecond of work. */
const MINIMUM_SHARE = 512;
/** Larger factories are sent within this many ticks, one minute at normal speed. */
const FOLLOW_TICKS = 1200;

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
  /** The last complete pass that found it. */
  pass: number;
}

/** The world totals without the lists that are followed. */
export function packTotals(resources: WorldResources): Uint8Array {
  const totals: Partial<WorldResources> = { ...resources };
  delete totals.factory;
  const environment: Partial<EnvironmentResources> = { ...resources.environment! };
  delete environment.connections;
  return packData({ ...totals, environment });
}

/** Sends the members of one list that are new. Its records are replaced, never edited, when they change. */
class ListFollower {
  private numbers = new Map<object, number>();
  private serial = 0;
  private list: readonly object[] = [];
  private ordered?: readonly object[];
  private next = 0;

  /** `lasting` leaves out what changes between saves. */
  public constructor(private readonly lasting: (record: object) => object) {}

  public take(list: readonly object[], limit: number): (readonly [number, object])[] {
    if (list !== this.list) {
      this.list = list;
      this.next = 0;
    }
    const taken: (readonly [number, object])[] = [];
    // A new list mostly holds records already sent, so passing over those is not counted.
    for (; this.next < list.length && taken.length < limit; this.next++) {
      const record = list[this.next];
      if (this.numbers.has(record)) continue;
      this.numbers.set(record, ++this.serial);
      taken.push([this.serial, this.lasting(record)]);
    }
    return taken;
  }

  /** The numbers in the list, once everything in it has been taken, if it is a different list. */
  public order(): Int32Array | undefined {
    if (this.ordered === this.list) return undefined;
    const previous = this.numbers;
    this.numbers = new Map();
    const order = new Int32Array(this.list.length);
    this.list.forEach((record, at) => {
      order[at] = previous.get(record)!;
      this.numbers.set(record, order[at]);
    });
    this.ordered = this.list;
    return order;
  }
}

export interface FollowedWorld {
  /** Every building, in any order. */
  readonly buildings: readonly SimulationEntity[];
  readonly lists: Readonly<Record<SavedList, readonly object[]>>;
}

/**
 * Keeps the save worker's copy of the lasting parts of the world up to date. A little is sent each
 * tick; `finish` compares everything, so nothing relies on being told what changed.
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
  private pass = 0;
  private next = 0;

  private take(entity: SimulationEntity): FollowedBuilding | undefined {
    const { id, kind, transform, building, transport } = entity;
    let sent = this.sent.get(entity);
    if (!sent) {
      sent = { number: ++this.serial, building: null, turn: null, filters: null, pass: 0 };
      this.sent.set(entity, sent);
    }
    sent.pass = this.pass;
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

  /** The next share of what the save worker does not have, if any. */
  public advance(world: FollowedWorld): SaveFollow | undefined {
    const total = world.buildings.length;
    const share = Math.max(MINIMUM_SHARE, Math.ceil(total / FOLLOW_TICKS));
    const buildings: FollowedBuilding[] = [];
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
    this.pass++;
    const buildings: FollowedBuilding[] = [];
    for (const entity of world.buildings) {
      const taken = this.take(entity);
      if (taken) buildings.push(taken);
    }
    const removed: number[] = [];
    if (this.sent.size > world.buildings.length)
      for (const [entity, { number, pass }] of this.sent)
        if (pass !== this.pass) {
          this.sent.delete(entity);
          removed.push(number);
        }
    const lists = this.parts(world, Infinity);
    const order: Partial<Record<SavedList, Int32Array>> = {};
    for (const name of ['routes', 'cables', 'pipes'] as const) {
      const numbers = this.lists[name].order();
      if (numbers) order[name] = numbers;
    }
    return { follow: packData({ buildings, lists } satisfies FollowedParts), removed, order };
  }
}
