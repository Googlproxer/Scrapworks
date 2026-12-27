export const SAVE_SCHEMA = 3;

/** Saves made before the binary format. They still load, and are written again as schema 3. */
export const OBJECT_SAVE_SCHEMA = 2;

export const SAVE_RETENTION = { manual: 3, auto: 5 } as const;

/** Saves that failed their check are counted apart, so they never replace one that passed. */
export const FAULTY_SAVE_RETENTION = 1;

export type SaveKind = keyof typeof SAVE_RETENTION;

export interface SaveOrigin {
  readonly runId: string;
  readonly token: string;
}

export interface SaveMetadata {
  readonly schema: typeof SAVE_SCHEMA | typeof OBJECT_SAVE_SCHEMA;
  readonly slot: string;
  readonly runId: string;
  readonly name: string;
  readonly kind: SaveKind;
  readonly sequence: number;
  readonly previousToken: string | null;
  readonly recoveredFrom: string | null;
  readonly origin: SaveOrigin | null;
  readonly worldId: string;
  readonly mapKey: string;
  readonly contentVersion: string;
  readonly physicsVersion: string;
  readonly savedAt: string;
  readonly token: string;
  readonly tick: number;
  /** Why the check made with this save could not load it. Absent when the check passed. */
  readonly fault?: string;
}

/** Everything standing in one square of the map, packed on its own. */
export interface SavedRegion {
  readonly column: number;
  readonly row: number;
  readonly entities: number;
  readonly bytes: Uint8Array;
}

/**
 * A world packed for storage by the simulation worker. The page stores and forwards the bytes; only
 * the worker unpacks the factory. The authored map is not repeated: `mapKey` identifies it exactly.
 */
export interface SavedWorld {
  readonly version: 4 | 5;
  readonly contentVersion: string;
  readonly physicsVersion: string;
  readonly worldId: string;
  readonly mapKey: string;
  readonly tick: number;
  /** The player alone, so the page can read it without unpacking a region. */
  readonly player: Uint8Array;
  /** World totals, research, environment, and power, belt and pipe connections. */
  readonly resources: Uint8Array;
  readonly physics: Uint8Array;
  readonly regions: readonly SavedRegion[];
}

/** A packed world, and why it would not load if the check made with it failed. */
export interface PackedSave {
  readonly world: SavedWorld;
  readonly fault?: string;
}

/** Durable player save. Session input/transport envelopes are deliberately excluded. */
export interface SaveSnapshot extends SaveMetadata {
  readonly world: SavedWorld;
}

export interface SaveCatalogIssue {
  /** Adapter-owned identity for deliberate cleanup; never a playable revision token. */
  readonly id: string;
  readonly label: string;
  readonly message: string;
}

export interface SaveCatalog {
  readonly revisions: readonly SaveMetadata[];
  readonly issues: readonly SaveCatalogIssue[];
}

export interface SaveRepository {
  catalog(): Promise<SaveCatalog>;
  deleteDamaged(id: string): Promise<void>;
  /** All retained metadata, newest first; payload corruption cannot hide history. */
  list(): Promise<readonly SaveMetadata[]>;
  load(token?: string): Promise<SaveSnapshot | undefined>;
  /** The stored record of a revision made before the binary format, for an unchanged export. */
  original(token: string): Promise<unknown>;
  /** Compare the run's latest commit, then atomically append, advance heads and prune. */
  save(snapshot: SaveSnapshot, expectedToken: string | null): Promise<void>;
  delete(
    token: string,
    scope?: 'run' | 'revision',
    expectedTokens?: readonly string[],
  ): Promise<void>;
  legacy(): Promise<boolean>;
  deleteLegacy(): Promise<void>;
  close(): void;
}
