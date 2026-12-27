/** Lists in the world totals that change only when something is built, removed or connected. */
export type SavedList = 'routes' | 'cables' | 'pipes';

/**
 * Parts of the world that stay the same between saves, packed once and kept by the save worker. The
 * simulation sends a few each tick, so a save finds almost all of them already there.
 */
export type SaveFollow = Uint8Array;

/** The items on every belt, node by node in building ID order, straight from the belt network. */
export interface SavedBelts {
  /** The network clock that `ready` counts in. */
  readonly now: number;
  /** Item names by code. Code zero is no item. */
  readonly items: readonly string[];
  readonly status: Uint8Array;
  readonly lastAnyLane: Int8Array;
  readonly counts: Uint8Array;
  readonly item: Int32Array;
  readonly ready: Int32Array;
  readonly lane: Uint8Array;
  readonly entry: Uint8Array;
  /** One value for each belt connection, in list order. */
  readonly cooldown: Int32Array;
  readonly lastItem: Int32Array;
  /** Whether the target took its last item from this connection. */
  readonly latest: Uint8Array;
}

/** Machine records as numbers. */
export interface SavedMachines {
  /** Item, recipe and source names by code. Code zero is nothing. */
  readonly texts: readonly (string | null)[];
  /** Codes, quantities and other whole numbers. */
  readonly whole: Int32Array;
  readonly exact: Float64Array;
  /** Where each machine's numbers start, in building ID order. */
  readonly wholeStart: Int32Array;
  readonly exactStart: Int32Array;
}

/**
 * Everything that may have changed since the last save, copied between two ticks. Together with the
 * parts the save worker already holds, it is one complete world.
 */
export interface SaveFrame {
  readonly version: 4 | 5;
  readonly contentVersion: string;
  readonly worldId: string;
  readonly mapKey: string;
  readonly tick: number;
  /** Anything the save worker has not been sent yet. */
  readonly follow: SaveFollow;
  /** Numbers of buildings that no longer exist. */
  readonly removed: readonly number[];
  /** The numbers each list holds, in order. Absent for a list that is the same as last time. */
  readonly order: Readonly<Partial<Record<SavedList, Int32Array>>>;
  /** Packed world totals without the lists above. */
  readonly resources: Uint8Array;
  /** Packed records of everything that is not a building. */
  readonly others: Uint8Array;
  readonly machines: SavedMachines;
  readonly belts: SavedBelts;
  readonly physics: import('./physics').PhysicsSnapshot;
}

export type SaveWorkerRequest =
  | { readonly kind: 'start'; readonly definition: import('./world').WorldDefinition }
  | { readonly kind: 'follow'; readonly follow: SaveFollow }
  | { readonly kind: 'save'; readonly id: number; readonly frame: SaveFrame };

export type SaveWorkerReply =
  | { readonly id: number; readonly saved: import('./save').PackedSave }
  | { readonly id: number; readonly error: string };
