import type { BalanceTuning } from './balance';

/**
 * Balance changes on top of the catalogues' starting numbers. The balancing tool at /dev/balance
 * writes this file, so change the numbers there.
 */
export const BALANCE_TUNING: BalanceTuning = {
  numbers: { scrapExtractionSeconds: 4 },
  recyclerOutcomes: [
    [
      { item: 'plate', quantity: 3 },
      { item: 'scrap', quantity: 2 },
    ],
    [
      { item: 'plate', quantity: 2 },
      { item: 'wire', quantity: 3 },
      { item: 'scrap', quantity: 1 },
    ],
    [
      { item: 'plate', quantity: 3 },
      { item: 'wire', quantity: 1 },
      { item: 'scrap', quantity: 1 },
    ],
    [
      { item: 'plate', quantity: 2 },
      { item: 'wire', quantity: 2 },
      { item: 'scrap', quantity: 2 },
    ],
    [
      { item: 'plate', quantity: 2 },
      { item: 'wire', quantity: 2 },
      { item: 'scrap', quantity: 2 },
    ],
  ],
};
