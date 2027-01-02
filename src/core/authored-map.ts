import type { WorldDefinition } from '../contracts/world';
import { Sha256 } from '@aws-crypto/sha256-js';

/** Object property order is serialization detail; every authored value and array order is identity. */
const landscapeKeys = new WeakMap<WorldDefinition, string>();

export function authoredMapKey(definition: WorldDefinition): string {
  const cached = landscapeKeys.get(definition);
  if (cached) return cached;

  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
      );
    return value;
  };

  // Painted trees only change what grows, so repainting them keeps existing saves valid.
  const value = JSON.stringify(canonical({ ...definition, trees: undefined }));
  if (!definition.landscape) return value;
  const hash = new Sha256();
  hash.update(value);
  const key = `landscape-v2:${Array.from(hash.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  if (Object.isFrozen(definition)) landscapeKeys.set(definition, key);
  return key;
}

export class PreviousWorldSaveError extends Error {}

const PREVIOUS_WORLD =
  'This save is from an earlier Scrapworks map that is no longer in the game. Start a New Game.';

const CHANGED_MAP =
  'This save is invalid because the map has changed. Delete the old save or start a New Game.';

/** Compare a save's map identity with the shipped map. Only landscapes have a hashed identity. */
export function assertSavedMap(mapKey: string, current: WorldDefinition): void {
  const shipped = authoredMapKey(current);
  if (mapKey === shipped) return;
  if (current.landscape && mapKey.startsWith('{')) throw new PreviousWorldSaveError(PREVIOUS_WORLD);
  throw new Error(CHANGED_MAP);
}

export function assertSameAuthoredMap(saved: WorldDefinition, current: WorldDefinition): void {
  if (saved === current) return;
  if (current.version === 2 && saved.version < 2) throw new PreviousWorldSaveError(PREVIOUS_WORLD);
  if (saved !== current && authoredMapKey(saved) !== authoredMapKey(current))
    throw new Error(CHANGED_MAP);
}
