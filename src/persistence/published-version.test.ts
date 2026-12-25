import { describe, expect, it } from 'vitest';
import { canContinueIn, readPublishedVersion } from './published-version';

const published = {
  version: '0123456',
  saves: {
    schemas: [2, 3],
    contentVersions: ['regional-progression-1'],
    physicsVersion: '0.21.0',
    mapKey: 'landscape-v2:a',
  },
};
const save = {
  schema: 3,
  contentVersion: 'regional-progression-1',
  physicsVersion: '0.21.0',
  mapKey: 'landscape-v2:a',
} as const;

describe('published version', () => {
  it('reads version.json and ignores anything else a server may answer with', () => {
    expect(readPublishedVersion(JSON.parse(JSON.stringify(published)))).toEqual(published);
    for (const value of [
      null,
      '<h1>404</h1>',
      { version: '0123456' },
      { ...published, version: 7 },
      { ...published, saves: { ...published.saves, schemas: ['3'] } },
      { ...published, saves: { ...published.saves, mapKey: undefined } },
    ])
      expect(readPublishedVersion(value)).toBeNull();
  });

  it('can continue a save only when its format, content, physics and map are all supported', () => {
    expect(canContinueIn(published, save)).toBe(true);
    expect(canContinueIn(published, { ...save, contentVersion: 'later-1' })).toBe(false);
    expect(canContinueIn(published, { ...save, physicsVersion: '0.20.0' })).toBe(false);
    expect(canContinueIn(published, { ...save, mapKey: 'landscape-v2:b' })).toBe(false);
    expect(canContinueIn({ ...published, saves: { ...published.saves, schemas: [4] } }, save)).toBe(
      false,
    );
  });
});
