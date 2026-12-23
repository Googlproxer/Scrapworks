import assert from 'node:assert/strict';
import { test } from 'vitest';
import { worldFixture } from '../../tests/support/world-fixture';
import type { WorldResources } from '../contracts/simulation';
import { Simulation } from './ecs-runtime';
import { packTotals, unpackTotals } from './totals-copy';

/** The totals of a new world, without the lists that a save sends separately. */
function newTotals(): WorldResources {
  const simulation = new Simulation(worldFixture());
  const { resources } = simulation.capture();
  simulation.dispose();
  delete resources.factory;
  return resources;
}

function check(totals: WorldResources): void {
  const { connections, ...environment } = totals.environment!;
  assert.deepEqual(connections, []);
  assert.deepEqual(unpackTotals(packTotals(totals)), { ...totals, environment });
}

test('land, tracks and lakes come back exactly', () => {
  const totals = newTotals();
  totals.groundWear = { '3,1': { 0: 12.5, 16383: 100 }, '4,1': { 7: 0.001 } };
  Object.assign(totals.environment!, {
    health: [0, 0.1, 100],
    landscapeHealth: {
      '0,0': { '*': 100 },
      '0,1': { 0: 33.333333, 12: 1e-6, '12/north-lake': 50 },
      '10,2': { 255: 99.999999 },
    },
    suppressedLand: { '0,1:12': true, '10,2:255': true },
    sources: [
      {
        id: 'north-lake',
        cells: [5, 6, 70_000],
        volume: 1.5,
        extracted: 0,
        consumed: 0,
        returned: 0,
      },
    ],
  });
  check(totals);
});

test('empty and absent land stay as they are', () => {
  const totals = newTotals();
  Object.assign(totals.environment!, { health: [], landscapeHealth: {}, suppressedLand: {} });
  check(totals);
  delete totals.environment!.landscapeHealth;
  delete totals.environment!.suppressedLand;
  check(totals);
});
