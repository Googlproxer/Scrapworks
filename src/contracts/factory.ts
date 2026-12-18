import type { InventoryData, ItemStack } from './simulation';
import type { UtilityKind, UtilityData, FluidCommand, EnvironmentSummary } from './environment';
import type { GridCell, QuarterTurn } from './world';
import type {
  TransportCommand,
  TransportKind,
  TransportResources,
  TransportSummary,
} from './transport';

export type EquipmentId =
  | UtilityKind
  | 'power-connection'
  | 'solar-panel'
  | 'wind-turbine'
  | 'recycler'
  | 'basic-fabricator'
  | 'medium-fabricator'
  | 'extractor'
  | 'laboratory'
  | 'item-storage'
  | TransportKind;

export type PlaceableKind = Exclude<EquipmentId, 'power-connection'>;

export type MachineKind = Exclude<EquipmentId, 'power-connection' | TransportKind>;

export interface FactoryJob {
  recipe: string;
  remaining: number;
  inputs: ItemStack[];
  outputs: ItemStack[];
  /** Completed manufactured output is owned by this bounded pending buffer and credited once. */
  outputCommitted: boolean;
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
  status: 'idle' | 'disabled' | 'missing-input' | 'no-power' | 'working' | 'blocked' | 'depleted';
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
  /** Placed machines whose current status needs attention, sorted by ID. */
  readonly alerts?: readonly MachineAlert[];
  readonly connections: readonly Readonly<PowerConnection>[];
}

/** Machine states that need the player's attention; idle and disabled machines are not alerts. */
export type MachineAlertStatus = Extract<
  MachineData['status'],
  'missing-input' | 'no-power' | 'blocked' | 'depleted'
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
  | { type: 'factory-dismantle'; target: string };

export function isFactoryCommand(command: { readonly type: string }): command is FactoryCommand {
  return (
    command.type.startsWith('factory-') ||
    command.type.startsWith('transport-') ||
    command.type.startsWith('fluid-')
  );
}
