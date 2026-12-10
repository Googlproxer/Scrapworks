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

  const value = JSON.stringify(canonical(definition));
  if (!definition.landscape) return value;
  const hash = new Sha256();
  hash.update(value);
  const key = `landscape-v2:${Array.from(hash.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  if (Object.isFrozen(definition)) landscapeKeys.set(definition, key);
  return key;
}

export class PreviousWorldSaveError extends Error {}

export function assertSameAuthoredMap(saved: WorldDefinition, current: WorldDefinition): void {
  if (current.version === 2 && saved.version < 2)
    throw new PreviousWorldSaveError(
      'This save belongs to the previous Scrapworks world. Start a New Game in Reclamation Basin.',
    );
  if (authoredMapKey(saved) !== authoredMapKey(current))
    throw new Error(
      'This save is invalid because the map has changed. Delete the old save or start a New Game.',
    );
}
