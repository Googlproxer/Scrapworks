import assert from 'node:assert/strict';
import { test } from 'vitest';
import { versionDefines } from './published-version.ts';

test('only a production build made from a known commit has a version to compare', () => {
  const environment = { GITHUB_SHA: '0123456789abcdef' };
  assert.deepEqual(versionDefines('production', environment), {
    NG_APP_BUILD_VERSION: '"0123456"',
  });
  assert.deepEqual(versionDefines('development', environment), {});
  assert.deepEqual(versionDefines('production', {}), {});
});
