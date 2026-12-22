import { MACHINES } from '@content/factory';
import {
  isPowerSourceKind,
  type MachineKind,
  type PowerConnection,
  type PowerSourceKind,
} from '@contracts/factory';
import type { SimulationEntity } from './opening-context';
import { WorkQueue } from './work-queue';

/** Machines joined by cables, with the clock that paces every job among them. */
export class PowerNetwork {
  /** Lowest source ID, or null for a group that nothing can power. */
  public readonly id: string | null = null;
  public readonly sources: Partial<Record<PowerSourceKind, number>> = {};
  public readonly generators: SimulationEntity[] = [];
  public readonly memberIds: readonly string[];
  /** Enabled only; refreshed when a member is switched. */
  public solarPanels = 0;
  public windTurbines = 0;
  public batteries: SimulationEntity[] = [];

  /** Seconds of fully powered work done since the network was built. */
  public clock = 0;
  /** Watts drawn by jobs in progress, which need no visit until they finish. */
  public runningWatts = 0;
  public readonly queue = new WorkQueue();

  public demand = 0;
  public supply = 0;
  /** Joules drawn this tick. */
  public drawn = 0;
  /** Settled watts drawn by consumers and renewable watts left unused. */
  public used = 0;
  public curtailed = 0;

  /** Members are in ID order. */
  public constructor(private readonly members: readonly SimulationEntity[]) {
    this.memberIds = members.map(({ id }) => id);
    for (const entity of members) {
      const kind = entity.building!.buildingId;
      if (!isPowerSourceKind(kind)) continue;
      this.id ??= entity.id;
      this.sources[kind] = (this.sources[kind] ?? 0) + 1;
      if (kind === 'coal-generator') this.generators.push(entity);
    }
    this.refreshSources();
  }

  /** The share of full speed that this tick's supply allows. */
  public get fraction(): number {
    return this.demand ? Math.min(1, this.supply / this.demand) : 0;
  }

  public refreshSources(): void {
    this.solarPanels = this.windTurbines = 0;
    this.batteries = [];
    if (this.id === null) return;
    for (const entity of this.members) {
      if (!entity.machine!.enabled) continue;
      const kind = entity.building!.buildingId;
      if (kind === 'solar-panel') this.solarPanels++;
      else if (kind === 'wind-turbine') this.windTurbines++;
      else if (kind === 'battery') this.batteries.push(entity);
    }
  }
}

/** Group machines by cable. An unwired machine that neither uses nor makes power has none. */
export function powerNetworks(
  machines: readonly SimulationEntity[],
  connections: readonly PowerConnection[],
): (PowerNetwork | undefined)[] {
  const index = new Map(machines.map((entity, at) => [entity.id, at]));
  const parents = Int32Array.from(machines.keys());

  const root = (at: number): number => {
    while (parents[at] !== at) at = parents[at] = parents[parents[at]];
    return at;
  };

  for (const { from, to } of connections) parents[root(index.get(to)!)] = root(index.get(from)!);
  const groups = new Map<number, SimulationEntity[]>();
  machines.forEach((entity, at) => {
    const group = groups.get(root(at));
    if (group) group.push(entity);
    else groups.set(root(at), [entity]);
  });
  const networks = new Map<number, PowerNetwork>();
  for (const [at, members] of groups) {
    const kind = members[0].building!.buildingId;
    if (members.length > 1 || MACHINES[kind as MachineKind].watts || isPowerSourceKind(kind))
      networks.set(at, new PowerNetwork(members));
  }
  return machines.map((_, at) => networks.get(root(at)));
}
