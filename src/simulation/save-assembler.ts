import {
  MATERIAL_PORTS,
  SORTER_OUTPUTS,
  transportCapacity,
  transportTravelTicks,
  TRANSPORT_STATUSES,
} from '@content/transport';
import type { MachineData } from '@contracts/factory';
import type { SavedWorld } from '@contracts/save';
import type { SavedBelts, SavedList, SaveFollow, SaveFrame } from '@contracts/save-frame';
import {
  requireInvariant as check,
  type EntityData,
  type WorldResources,
} from '@contracts/simulation';
import type { MaterialConnection, MaterialRoute, TransitUnit } from '@contracts/transport';
import { packData, unpackData } from '@core/packed-data';
import { packWorld } from '@core/saved-world';
import type { FollowedParts } from './save-follower';

/** Rebuilds belt records from the copied arrays, visiting belts in the same order as the network. */
class BeltReader {
  private node = 0;
  private base = 0;

  public constructor(
    private readonly belts: SavedBelts,
    private readonly stepSeconds: number,
  ) {}

  public next({ building, transport }: EntityData): EntityData['transport'] {
    const { belts, base } = this;
    const node = this.node++;
    if (!transport) return undefined;
    const { buildingId, rise } = building!;
    this.base +=
      transportCapacity(buildingId) * (buildingId === 'sorter' ? SORTER_OUTPUTS.length : 1);
    const travel = transportTravelTicks(transport.turn, this.stepSeconds, rise);
    const units: TransitUnit[] = [];
    for (let at = base; at < base + belts.counts[node]; at++)
      units.push({
        item: belts.items[belts.item[at]],
        lane: belts.lane[at],
        progress: travel - Math.max(0, belts.ready[at] - belts.now),
        ...(belts.entry[at] ? { entry: MATERIAL_PORTS[belts.entry[at] - 1] } : {}),
      });
    const lastAnyLane = belts.lastAnyLane[node];
    return {
      turn: transport.turn,
      filters: transport.filters,
      units,
      status: TRANSPORT_STATUSES[belts.status[node]],
      ...(lastAnyLane < 0 ? {} : { lastAnyLane }),
    };
  }

  public get visited(): number {
    return this.node;
  }
}

interface HeldBuilding {
  readonly machine: boolean;
  readonly record: EntityData;
}

const LISTS = ['routes', 'cables', 'pipes'] as const satisfies readonly SavedList[];

/** The lasting parts, unpacked for one save. */
interface OpenParts {
  readonly buildings: Map<number, HeldBuilding>;
  readonly lists: Record<SavedList, Map<number, object>>;
}

/**
 * The save worker's half of a save: joins each frame to the lasting parts it holds and packs it.
 * Those parts stay packed between saves, because as records they take fifteen times the memory.
 */
export class SaveAssembler {
  private held: SaveFollow[] = [];
  private readonly removed = new Set<number>();
  private readonly order: Record<SavedList, Int32Array> = {
    routes: new Int32Array(),
    cables: new Int32Array(),
    pipes: new Int32Array(),
  };

  /** Memory taken between saves. */
  public get heldBytes(): number {
    return this.held.reduce((total, { length }) => total + length, 0);
  }

  public follow(follow: SaveFollow): void {
    this.held.push(follow);
  }

  private open(): OpenParts {
    const parts: OpenParts = {
      buildings: new Map(),
      lists: { routes: new Map(), cables: new Map(), pipes: new Map() },
    };
    let received = 0;
    for (const follow of this.held) {
      const { buildings, lists } = unpackData(follow) as FollowedParts;
      received += buildings.length;
      for (const [number, machine, record] of buildings)
        if (!this.removed.has(number)) parts.buildings.set(number, { machine, record });
      for (const name of LISTS) {
        received += lists[name].length;
        for (const [number, record] of lists[name]) parts.lists[name].set(number, record);
      }
    }
    for (const name of LISTS) {
      const listed = new Map<number, object>();
      for (const number of this.order[name]) {
        const record = parts.lists[name].get(number);
        check(record, 'The save worker is missing a connection.');
        listed.set(number, record);
      }
      parts.lists[name] = listed;
    }
    const current = LISTS.reduce((n, name) => n + parts.lists[name].size, parts.buildings.size);
    if (received > 2 * current) this.compact(parts);
    return parts;
  }

  /** Drop what has been replaced or removed since it was sent. */
  private compact({ buildings, lists }: OpenParts): void {
    this.held = [
      packData({
        buildings: Array.from(
          buildings,
          ([number, { machine, record }]) => [number, machine, record] as const,
        ),
        lists: { routes: [...lists.routes], cables: [...lists.cables], pipes: [...lists.pipes] },
      } satisfies FollowedParts),
    ];
    this.removed.clear();
  }

  public save(frame: SaveFrame): SavedWorld {
    const { belts } = frame;
    this.follow(frame.follow);
    for (const number of frame.removed) this.removed.add(number);
    for (const name of LISTS) this.order[name] = frame.order[name] ?? this.order[name];
    const { buildings, lists } = this.open();
    const totals = unpackData(frame.resources) as WorldResources;

    const cursors: Record<string, string> = {};
    const routes = [...lists.routes.values()] as MaterialRoute[];
    check(routes.length === belts.cooldown.length, 'The belt connections do not match the save.');
    const connections = routes.map((route, link): MaterialConnection => {
      if (belts.latest[link]) cursors[route.to] = route.id;
      return {
        ...route,
        cooldown: belts.cooldown[link],
        lastItem: belts.items[belts.lastItem[link]] || null,
      };
    });

    const held = [...buildings.values()].sort(({ record: a }, { record: b }) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    const machines = unpackData(frame.machines) as MachineData[];
    const reader = new BeltReader(belts, totals.stepSeconds);
    let machine = 0;
    const entities = unpackData(frame.others) as EntityData[];
    for (const building of held) {
      const transport = reader.next(building.record);
      entities.push({
        ...building.record,
        ...(building.machine ? { machine: machines[machine++] } : {}),
        ...(transport ? { transport } : {}),
      });
    }
    check(
      reader.visited === belts.counts.length && machine === machines.length,
      'The buildings do not match the save.',
    );
    return packWorld({
      version: frame.version,
      contentVersion: frame.contentVersion,
      definition: { mapKey: frame.mapKey },
      resources: {
        ...totals,
        environment: {
          ...totals.environment!,
          connections: [...lists.pipes.values()] as never,
        },
        factory: {
          connections: [...lists.cables.values()] as never,
          transport: { connections, cursors },
        },
      },
      entities,
      physics: frame.physics,
    });
  }
}
