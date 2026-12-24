import assert from 'node:assert/strict';
import { test } from 'vitest';
import { analyticsDefines, buildConfiguration } from './analytics.ts';

const environment = {
  NG_APP_POSTHOG_PROJECT_TOKEN: 'phc_token',
  NG_APP_POSTHOG_HOST: 'https://eu.i.posthog.com',
  GITHUB_SHA: '0123456789abcdef',
};

test('the build configuration is read from every form the CLI accepts', () => {
  assert.equal(buildConfiguration(['--stats-json']), 'production');
  assert.equal(buildConfiguration(['--configuration', 'development']), 'development');
  assert.equal(buildConfiguration(['-c', 'development']), 'development');
  assert.equal(buildConfiguration(['--configuration=development']), 'development');
});

test('only a production build with both settings can send analytics', () => {
  assert.deepEqual(analyticsDefines('production', environment), {
    NG_APP_POSTHOG_PROJECT_TOKEN: '"phc_token"',
    NG_APP_POSTHOG_HOST: '"https://eu.i.posthog.com"',
    NG_APP_BUILD_VERSION: '"0123456"',
  });
  assert.deepEqual(analyticsDefines('development', environment), {});
  assert.deepEqual(analyticsDefines('production', {}), {});
  // GitHub passes an unset repository variable as an empty string.
  assert.deepEqual(analyticsDefines('production', { ...environment, NG_APP_POSTHOG_HOST: '' }), {});
});
