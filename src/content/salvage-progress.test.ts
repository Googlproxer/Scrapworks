import assert from 'node:assert/strict';
import { test } from 'vitest';
import { OPENING_SETTINGS, salvageProgress } from './opening';

test('salvage progress follows the active tool and is null when idle', () => {
  assert.equal(salvageProgress(null), null);
  assert.equal(salvageProgress({ tool: null, state: { salvage: null } }), null);
  const hand = OPENING_SETTINGS.handSalvageSeconds;
  assert.equal(salvageProgress({ tool: null, state: { salvage: { remaining: hand / 4 } } }), 0.75);
  const prybar = OPENING_SETTINGS.prybarSalvageSeconds;
  assert.equal(salvageProgress({ tool: 'prybar', state: { salvage: { remaining: prybar } } }), 0);
  assert.equal(salvageProgress({ tool: 'prybar', state: { salvage: { remaining: -1 } } }), 1);
});
