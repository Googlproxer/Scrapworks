import type { BalanceTuning } from '@content/balance';

/**
 * Tests load this in place of `content/balance-tuning.ts`. They check rules against the starting
 * numbers, so tuning the game never breaks them. `balance-tuning.test.ts` checks the real tuning.
 */
export const BALANCE_TUNING: BalanceTuning = {};
