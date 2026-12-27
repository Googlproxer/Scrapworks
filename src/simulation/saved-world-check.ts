import type { SavedWorld } from '@contracts/save';
import type { WorldDefinition } from '@contracts/world';
import { unpackWorld } from '@core/saved-world';
import { loadPlayerSave } from './rebalanced-save';

/**
 * Read a packed world back as loading it would, up to rebuilding its physics. Returns the reason if
 * it would be refused.
 */
export function savedWorldFault(
  world: SavedWorld,
  definition: WorldDefinition,
): string | undefined {
  try {
    loadPlayerSave(unpackWorld(world, definition));
    return undefined;
  } catch (error) {
    return error instanceof Error && error.message ? error.message : 'Unknown problem.';
  }
}
