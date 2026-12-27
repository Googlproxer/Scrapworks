import { OBJECT_SAVE_SCHEMA, SAVE_SCHEMA, type SaveMetadata } from '@contracts/save';
import { RAPIER_VERSION } from '@contracts/physics';
import { NEW_GAME_OPENING, openingCatalogue } from '@content/opening';
import { PRE_GRID_CONTENT } from './object-saves';

/**
 * - `ready`: loads and plays with the current rules.
 * - `earlier-rules`: loads, but keeps the research and recipes it was started with.
 * - `faulty`: the check made with it could not load it, so it may not load.
 * - `checking`: metadata is fine; the shipped map has not been read yet.
 * - `new-game`: this version cannot play it. Export still works.
 */
export type SaveCompatibilityState = 'ready' | 'earlier-rules' | 'faulty' | 'checking' | 'new-game';

export interface SaveCompatibility {
  readonly state: SaveCompatibilityState;
  /** Short state for a one-line badge. */
  readonly label: string;
  /** Short reason after the label; empty when the label says it all. */
  readonly reason: string;
  /** One or two plain sentences on what the player can do. */
  readonly detail: string;
  /** Load is offered; `new-game` revisions are export-only. */
  readonly playable: boolean;
}

export interface SaveCompatibilityContext {
  /** Canonical key of the map this build ships, once read. */
  readonly mapKey?: string;
  /** Why an earlier load of this revision failed in this session, if it did. */
  readonly loadFailure?: string;
}

const EXPORT_HINT = 'Export it to keep a copy, or start a New Game.';

const blocked = (reason: string, detail: string): SaveCompatibility => ({
  state: 'new-game',
  label: 'Needs a New Game',
  reason,
  detail: `${detail} ${EXPORT_HINT}`,
  playable: false,
});

/**
 * Judge a saved revision from its metadata alone, so the catalogue can label every revision
 * without reading payloads. The worker still validates the full save when it is loaded.
 */
export function saveCompatibility(
  save: Pick<SaveMetadata, 'schema' | 'contentVersion' | 'physicsVersion' | 'mapKey' | 'fault'>,
  context: SaveCompatibilityContext = {},
): SaveCompatibility {
  if (save.schema !== SAVE_SCHEMA && save.schema !== OBJECT_SAVE_SCHEMA)
    return blocked('older format', 'This save uses a format this version cannot read.');
  if (PRE_GRID_CONTENT.has(save.contentVersion))
    return blocked('before the 1 m grid', 'This save was made before the 1 m construction grid.');
  if (!openingCatalogue(save.contentVersion))
    return blocked(
      'unknown content',
      `This save was made with game content (${save.contentVersion}) that this version does not include.`,
    );
  if (save.physicsVersion !== RAPIER_VERSION)
    return blocked(
      'older physics',
      `This save was made with physics engine ${save.physicsVersion}; this version uses ${RAPIER_VERSION}.`,
    );
  if (context.mapKey !== undefined && context.mapKey !== save.mapKey)
    return blocked('map changed', 'The world map has changed since this save.');
  if (context.loadFailure !== undefined)
    return blocked(
      'failed to load',
      `This version could not load this save: ${context.loadFailure}`,
    );
  if (save.fault !== undefined)
    return {
      state: 'faulty',
      label: 'May not load',
      reason: 'failed its check',
      detail: `The game found a fault when it made this save: ${save.fault.replace(/\.$/, '')}. You can try it, or load an earlier save.`,
      playable: true,
    };
  if (context.mapKey === undefined)
    return {
      state: 'checking',
      label: 'Checking map',
      reason: '',
      detail: 'The map check finishes when game data has downloaded. You can still try to load it.',
      playable: true,
    };
  if (save.contentVersion !== NEW_GAME_OPENING.content.version)
    return {
      state: 'earlier-rules',
      label: 'Earlier rules',
      reason: 'original research',
      detail:
        'This save loads with the research, recipes and prices it was started with. Start a New Game to play the current progression.',
      playable: true,
    };
  return {
    state: 'ready',
    label: 'Works with this version',
    reason: '',
    detail: 'This save loads with the current rules and map.',
    playable: true,
  };
}

/** The save was kept, but the check made with it could not load it. */
export class SaveFaultError extends Error {
  public override readonly name = 'SaveFaultError';

  public constructor(reason: string) {
    super(
      `This save was kept, but it may not load (${reason.replace(/\.$/, '')}). Earlier saves that passed the check are kept too.`,
    );
  }
}

/** A save that passed its envelope checks but that this version's simulation cannot rebuild. */
export class SaveIncompatibleError extends Error {
  public readonly reason: string;

  public constructor(cause: unknown, subject: 'save' | 'backup' = 'save') {
    const reason = cause instanceof Error && cause.message ? cause.message : 'Unknown problem.';
    super(
      `This ${subject} does not work with this version of Scrapworks (${reason.replace(/\.$/, '')}). ${EXPORT_HINT}`,
    );
    this.reason = reason;
  }
}
