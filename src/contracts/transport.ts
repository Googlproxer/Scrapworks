/** Local side names rotate with the building; front is +Z at rotation zero. */
import type { ReadonlyData } from './readonly-data';

export type PortFacing = 'front' | 'right' | 'back' | 'left';
export type MaterialPort = PortFacing | 'back-2';
export type TransportKind = 'conveyor' | 'sorter';
export type ConveyorTurn = 'straight' | 'left' | 'right';

/** Which corner a new belt or pipe takes when neighbours on both sides could feed its exit. */
export type PlacementCorner = Exclude<ConveyorTurn, 'straight'>;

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

/** A connection without the timers that change as it works. */
export type MaterialRoute = Readonly<
  Pick<MaterialConnection, 'id' | 'from' | 'output' | 'to' | 'input'>
>;

/** An item on a belt. Its place follows from the current tick, so a moving item is not a change. */
export interface BeltUnit extends Readonly<Omit<TransitUnit, 'progress'>> {
  /** The tick at which it reaches the exit, if nothing holds it there longer. */
  readonly arrives: number;
}

export interface BeltView extends ReadonlyData<Pick<TransportData, 'turn' | 'filters' | 'status'>> {
  readonly id: string;
  readonly units: readonly BeltUnit[];
}

/** A belt or sorter holding an item that nothing downstream accepts. */
export interface TransportJam {
  readonly id: string;
  readonly buildingId: string;
}

export interface TransportSummary {
  readonly connections: readonly MaterialRoute[];
  /** Belts and sorters. The game's own view holds only those near the player. */
  readonly segments: readonly BeltView[];
  /** Everywhere, near or not. A new one can take a second to be reported in a very large factory. */
  readonly jams: readonly TransportJam[];
}

export type TransportCommand =
  | {
      type: 'transport-configure';
      target: string;
      turn: ConveyorTurn;
      filters: TransportFilters;
    }
  | { type: 'transport-collect'; target: string };
