import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  balanceProblems,
  balanceRules,
  compactTuning,
} from '../app/features/balance-tool/balance-rules';
import { readTuning } from './balance';
// Relative on purpose: other tests load the starting numbers in place of '@content/balance-tuning'.
import { BALANCE_TUNING } from './balance-tuning';

test('the tuned numbers are ones the game accepts', () => {
  assert.deepEqual(readTuning(BALANCE_TUNING), BALANCE_TUNING);
  assert.deepEqual(compactTuning(BALANCE_TUNING), BALANCE_TUNING);
  assert.deepEqual(balanceProblems(balanceRules(BALANCE_TUNING)), []);
});
