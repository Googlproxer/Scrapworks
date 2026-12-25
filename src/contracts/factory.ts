import type { InventoryData, ItemStack } from './simulation';
import type {
  CardinalDirection,
  EnvironmentSummary,
  EnvironmentTotals,
  FluidCommand,
  FluidConnection,
  Garden,
  UtilityData,
  UtilityKind,
} from './environment';
import type { ListChanges } from './list-changes';
import type { GridCell, QuarterTurn } from './world';
import type { VehicleModel } from './vehicle';
import type {
  BeltView,
  MaterialRoute,
  TransportCommand,
  TransportJam,
  TransportKind,
  TransportResources,
  TransportSummary,
} from './transport';

export type EquipmentId =
  | UtilityKind
  | 'power-connection'
  | 'power-pylon'
  | 'solar-panel'
  | 'wind-turbine'
  | 'recycler'
  | 'basic-fabricator'
  | 'medium-fabricator'
  | 'advanced-fabricator'
  | 'coal-smelter'
  | 'smelter'
  | 'extractor'
  | 'deep-extractor'
  | 'laboratory'
  | 'item-storage'
  | 'depot-storage'
  | VehicleModel
  | TransportKind;

export type PlaceableKind = Exclude<EquipmentId, 'power-connection'>;

export type MachineKind = Exclude<EquipmentId, 'power-connection' | TransportKind | VehicleModel>;

/** Machines that dig up the deposit they stand on. */
export type ExtractorKind = Extract<MachineKind, 'extractor' | 'deep-extractor'>;

export const isExtractor = (id: unknown): id is ExtractorKind =>
  id === 'extractor' || id === 'deep-extractor';

/** Buildings that keep items in one inventory, which belts both fill and empty. */
export type StorageKind = Extract<MachineKind, 'item-storage' | 'depot-storage'>;

export const isItemStorage = (id: unknown): id is StorageKind =>
  id === 'item-storage' || id === 'depot-storage';

export interface FactoryJob {
  recipe: string;
  remaining: number;
  inputs: ItemStack[];
  outputs: ItemStack[];
  /** Completed manufactured output is owned by this bounded pending buffer and credited once. */
  outputCommitted: boolean;
  /** Extraction slowed by damaged land around an opened gated deposit, below 1; else omitted. */
  flow?: number;
}

export interface MachineData {
  utility?: UtilityData;
  enabled: boolean;
  recipe: string | null;
  deposit: string | null;
  input: InventoryData;
  output: InventoryData;
  job: FactoryJob | null;
  random: { state: number; sequence: number[]; cursor: number };
  requested: number;
  allocated: number;
  /** Smelting pollution since the last environment update; other machines omit it. */
  emissions?: number;
  status:
    | 'idle'
    | 'disabled'
    | 'missing-input'
    | 'no-power'
    | 'working'
    | 'blocked'
    | 'depleted'
    | 'needs-restoration'
    | 'restricted';
}

export const POWER_TERMINAL_ID = 'power';

export interface PowerConnectionRequest {
  from: string;
  to: string;
  fromPort?: typeof POWER_TERMINAL_ID;
  toPort?: typeof POWER_TERMINAL_ID;
}

export interface PowerConnection {
  id: string;
  from: string;
  fromPort: typeof POWER_TERMINAL_ID;
  to: string;
  toPort: typeof POWER_TERMINAL_ID;
}

/** Buildings that put power onto a wired network. Batteries only return stored power. */
export type PowerSourceKind = 'solar-panel' | 'wind-turbine' | 'coal-generator' | 'battery';

export const POWER_SOURCE_KINDS: readonly PowerSourceKind[] = [
  'solar-panel',
  'wind-turbine',
  'coal-generator',
  'battery',
];

export const isPowerSourceKind = (id: unknown): id is PowerSourceKind =>
  POWER_SOURCE_KINDS.includes(id as PowerSourceKind);

/**
 * One wire-connected group of machines that holds at least one power source. Groups merge when a
 * wire joins them and split when a wire or building between them is removed. Derived each tick from
 * the wire graph, so it is never saved.
 */
export interface PowerNetworkSummary {
  /** The lowest power source ID, so a network keeps its ID while that source stays on it. */
  readonly id: string;
  /** Every machine on the network, sorted by ID. */
  readonly members: readonly string[];
  /** Count of each power source kind on the network. */
  readonly sources: Readonly<Partial<Record<PowerSourceKind, number>>>;
  /** Watts the network could supply this tick, including battery discharge. */
  readonly available: number;
  /** Watts its runnable consumers asked for. */
  readonly requested: number;
  /** Watts its consumers actually drew. */
  readonly used: number;
  /** Renewable watts nobody could use or store. */
  readonly curtailed: number;
  /** Joules held in the network's batteries, and the most they can hold. */
  readonly stored: number;
  readonly capacity: number;
}

export interface FactoryResources {
  connections: PowerConnection[];
  transport?: TransportResources;
}

export interface FactorySummary {
  readonly opening?: {
    readonly extractedScrap: boolean;
    readonly collectedExtractorOutput: boolean;
    readonly deliveredScrap: boolean;
    readonly recycledDeliveredScrap: boolean;
    readonly collectedRecyclerOutput: boolean;
    readonly resumedWorkingLine: boolean;
    readonly extractor: OpeningMachineSummary | null;
    readonly recycler: OpeningMachineSummary | null;
  };
  readonly environment?: EnvironmentSummary;
  readonly transport?: TransportSummary;
  readonly daylight: number;
  readonly wind: number;
  readonly windScale?: number;
  readonly available: number;
  readonly requested: number;
  readonly used: number;
  readonly curtailed: number;
  /** Wired power networks that hold a power source, sorted by ID. Consumers wired to no source count only in the totals above. */
  readonly networks?: readonly PowerNetworkSummary[];
  /**
   * Placed machines whose current status needs attention, in no particular order. A new one can
   * take a second to be reported in a very large factory.
   */
  readonly alerts?: readonly MachineAlert[];
  readonly connections: readonly Readonly<PowerConnection>[];
}

export type PowerNetworkMembers = Pick<PowerNetworkSummary, 'id' | 'members' | 'sources'>;

export interface JunctionOverflow {
  readonly id: string;
  readonly direction: CardinalDirection;
}

/** The parts of a factory summary that grow with the factory. A missing list has not changed. */
export interface FactoryChanges {
  readonly wires?: ListChanges<Readonly<PowerConnection>>;
  readonly members?: ListChanges<PowerNetworkMembers>;
  readonly alerts?: ListChanges<MachineAlert>;
  readonly pipes?: ListChanges<Readonly<FluidConnection>>;
  readonly overflows?: ListChanges<JunctionOverflow>;
  readonly gardens?: ListChanges<Garden>;
  readonly routes?: ListChanges<MaterialRoute>;
  readonly belts?: ListChanges<BeltView>;
  readonly jams?: ListChanges<TransportJam>;
}

/** The parts of a factory summary that are sent whole every time. */
export interface FactoryTotals extends Omit<
  FactorySummary,
  'environment' | 'transport' | 'networks' | 'alerts' | 'connections'
> {
  readonly environment: EnvironmentTotals;
  readonly networks: readonly Omit<PowerNetworkSummary, 'members' | 'sources'>[];
}

export interface FactoryUpdate {
  readonly totals: FactoryTotals;
  readonly changes: FactoryChanges;
}

/** Machine states that need the player's attention; idle and disabled machines are not alerts. */
export type MachineAlertStatus = Extract<
  MachineData['status'],
  'missing-input' | 'no-power' | 'blocked' | 'depleted' | 'needs-restoration' | 'restricted'
>;

export interface MachineAlert {
  readonly id: string;
  readonly buildingId: string;
  readonly status: MachineAlertStatus;
}

export interface OpeningMachineSummary {
  readonly id: string;
  readonly status: MachineData['status'];
  readonly hasOutput: boolean;
  readonly requested: number;
  readonly allocated: number;
}

export type FactoryCommand =
  | FluidCommand
  | TransportCommand
  | { type: 'factory-place-active'; cell: GridCell; rotation: QuarterTurn }
  | { type: 'factory-place'; equipment: PlaceableKind; cell: GridCell; rotation: QuarterTurn }
  | { type: 'factory-configure'; target: string; enabled: boolean; recipe: string | null }
  | { type: 'factory-collect-output'; target: string }
  | {
      type: 'factory-transfer';
      target: string;
      buffer: 'input' | 'output';
      direction: 'load' | 'unload';
      item: string;
      quantity: number;
      /** Exact slot in the bag when loading, or in the selected buffer when unloading. */
      sourceSlot?: number;
    }
  | (PowerConnectionRequest & { type: 'factory-connect' })
  | (PowerConnectionRequest & { type: 'factory-connect-active' })
  | { type: 'factory-disconnect'; connection: string }
  | {
      type: 'factory-dismantle';
      target: string;
      /** Required to remove a machine that is working; otherwise the command is refused as busy. */
      confirmed?: boolean;
    };

export function isFactoryCommand(command: { readonly type: string }): command is FactoryCommand {
  return (
    command.type.startsWith('factory-') ||
    command.type.startsWith('transport-') ||
    command.type.startsWith('fluid-')
  );
}
