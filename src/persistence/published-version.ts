import type { PublishedVersion } from '@contracts/published-version';
import type { SaveMetadata } from '@contracts/save';

/** Reads a downloaded `version.json`. Anything unexpected counts as no answer. */
export function readPublishedVersion(value: unknown): PublishedVersion | null {
  if (!isRecord(value) || typeof value['version'] !== 'string' || !isRecord(value['saves']))
    return null;
  const { schemas, contentVersions, physicsVersion, mapKey } = value['saves'];
  if (
    !Array.isArray(schemas) ||
    !schemas.every((schema) => typeof schema === 'number') ||
    !Array.isArray(contentVersions) ||
    !contentVersions.every((version) => typeof version === 'string') ||
    typeof physicsVersion !== 'string' ||
    typeof mapKey !== 'string'
  )
    return null;
  return { version: value['version'], saves: { schemas, contentVersions, physicsVersion, mapKey } };
}

/** The same questions as `saveCompatibility`, asked of a version that is not running yet. */
export function canContinueIn(
  published: PublishedVersion,
  save: Pick<SaveMetadata, 'schema' | 'contentVersion' | 'physicsVersion' | 'mapKey'>,
): boolean {
  const { saves } = published;
  return (
    saves.schemas.includes(save.schema) &&
    saves.contentVersions.includes(save.contentVersion) &&
    saves.physicsVersion === save.physicsVersion &&
    saves.mapKey === save.mapKey
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
