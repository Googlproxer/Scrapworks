/** Local side names rotate with the building; front is +Z at rotation zero. */
import type { ReadonlyData } from './readonly-data';

export type PortFacing = 'front' | 'right' | 'back' | 'left';
export type MaterialPort = PortFacing | 'back-2';
export type TransportKind = 'conveyor' | 'sorter';
export type ConveyorTurn = 'straight' | 'left' | 'right';

export const ANY_TRANSPORT_FILTER = 'any';

/** An item ID, the Any filter, or a closed output. */
type ItemFilter = string | null;
export type TransportFilters = [ItemFilter, ItemFilter] | [ItemFilter, ItemFilter, ItemFilter];

export interface TransitUnit {
  item: string;
  /** Integer simulation ticks, capped while blocked. */
  progress: number;
  lane: number;
  /** Side feeds retain the edge they entered from for presentation. */
  entry?: PortFacing;
}

export interface TransportData {
  turn: ConveyorTurn;
  filters: TransportFilters;
  units: TransitUnit[];
  status: 'idle' | 'moving' | 'blocked' | 'disconnected' | 'incompatible';
  /** Last sorter lane assigned through an Any filter, if one has been used. */
  lastAnyLane?: number;
}

export interface MaterialConnection {
  id: string;
  from: string;
  output: MaterialPort;
  to: string;
  input: MaterialPort;
  cooldown: number;
  lastItem: string | null;
}

export interface TransportResources {
  connections: MaterialConnection[];
  /** Last accepted incoming edge per destination, for deterministic round-robin merging. */
  cursors: Record<string, string>;
}

export interface TransportSummary {
  readonly connections: readonly Readonly<MaterialConnection>[];
  readonly segments: readonly ({ readonly id: string } & ReadonlyData<TransportData>)[];
}

export type TransportCommand =
  | {
      type: 'transport-configure';
      target: string;
      turn: ConveyorTurn;
      filters: TransportFilters;
    }
  | { type: 'transport-collect'; target: string };
