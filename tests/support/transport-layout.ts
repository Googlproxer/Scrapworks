import type { QuarterTurn } from '../../src/contracts/world.ts';
import type { ConveyorTurn } from '../../src/contracts/transport.ts';

/** One-metre conveyor route around the compact construction fixture. */
export const SCRAP_RETURN_ROUTE: readonly [number, number, QuarterTurn, ConveyorTurn][] = [
  [8, 14, 0, 'straight'],
  [8, 15, 0, 'left'],
  [7, 15, 3, 'straight'],
  [6, 15, 3, 'straight'],
  [5, 15, 3, 'straight'],
  [4, 15, 3, 'straight'],
  [3, 15, 3, 'left'],
  [3, 14, 2, 'straight'],
  [3, 13, 2, 'straight'],
  [3, 12, 2, 'straight'],
  [3, 11, 2, 'straight'],
  [3, 10, 2, 'straight'],
  [3, 9, 2, 'straight'],
  [3, 8, 2, 'straight'],
  [3, 7, 2, 'left'],
  [4, 7, 1, 'straight'],
  [5, 7, 1, 'straight'],
  [6, 7, 1, 'straight'],
  [7, 7, 1, 'straight'],
  [8, 7, 1, 'straight'],
  [9, 7, 1, 'left'],
  [9, 8, 0, 'straight'],
  [9, 9, 0, 'straight'],
  [9, 10, 0, 'left'],
  [8, 10, 3, 'right'],
];

/** Return path plus the extractor's turning feed segment. */
export const TRANSPORT_CONVEYOR_COUNT = SCRAP_RETURN_ROUTE.length + 1;

/** Shipped-map diagnostic. The return line passes west of the mover’s complete travel. */
export const OPENING_RETURN_ROUTE: readonly [number, number, QuarterTurn, ConveyorTurn][] = [
  [6, 19, 0, 'straight'],
  [6, 20, 0, 'left'],
  [5, 20, 3, 'straight'],
  [4, 20, 3, 'straight'],
  [3, 20, 3, 'straight'],
  [2, 20, 3, 'left'],
  [2, 19, 2, 'straight'],
  [2, 18, 2, 'straight'],
  [2, 17, 2, 'straight'],
  [2, 16, 2, 'straight'],
  [2, 15, 2, 'straight'],
  [2, 14, 2, 'left'],
  [3, 14, 1, 'straight'],
  [4, 14, 1, 'straight'],
  [5, 14, 1, 'left'],
  [5, 15, 0, 'straight'],
];
export const OPENING_FEED_ROWS = [12, 13, 14, 15] as const;
export const OPENING_CONVEYOR_COUNT = OPENING_RETURN_ROUTE.length + OPENING_FEED_ROWS.length;
