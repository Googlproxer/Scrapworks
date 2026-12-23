import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  GROUND_WEAR_CELLS,
  MAX_GROUND_WEAR,
  type GroundWearChunks,
} from '../contracts/ground-wear';
import type { WorldDefinition } from '../contracts/world';
import {
  ESTABLISHED_WEAR,
  FADE_INTERVAL_TICKS,
  GroundWear,
  PASS_WEAR,
  validGroundWear,
  type WheelContact,
} from './ground-wear';

const definition = {
  grid: { origin: { x: -64, z: -64 }, columns: 64, rows: 64, metresPerCell: 2 },
} as WorldDefinition;

/** A wheel rolling north along a cell centre line, x = 0.25, from z = 0 to z = 10. */
function pass(x = 0.25): WheelContact[] {
  return Array.from({ length: 50 }, (_, n) => ({ x, z: (n + 1) * 0.2, dx: 0, dz: 0.2 }));
}

function cellsOf(resources: { groundWear?: GroundWearChunks }) {
  // x = 0.25 and z in (0, 10] lie in chunk 1,1, local column 0, rows 0 to 20.
  return resources.groundWear?.['1,1'] ?? {};
}

test('a wheel wears one lane of cells along its travel and saturates with repeated passes', () => {
  const resources: { groundWear?: GroundWearChunks } = {};
  const wear = new GroundWear(definition, resources);
  assert.equal(wear.publication(false, true), undefined);
  wear.deposit([{ x: 0, z: 0, dx: 0.0001, dz: 0 }]);
  assert.equal(resources.groundWear, undefined, 'a creeping wheel leaves nothing');
  wear.deposit(pass());
  const cells = cellsOf(resources);
  const lane = Object.keys(cells).map(Number);
  assert(
    lane.every((index) => index % GROUND_WEAR_CELLS === 0),
    'one 0.5 m column wide',
  );
  // The first samples share a little wear with the chunk to the south.
  const total = Object.values(resources.groundWear!)
    .flatMap((chunk) => Object.values(chunk))
    .reduce((sum, value) => sum + value, 0);
  assert(Math.abs(total - PASS_WEAR * 20) < 0.1, `total ${total}`);
  for (let row = 2; row < 19; row++)
    assert(Math.abs(cells[row * GROUND_WEAR_CELLS] - PASS_WEAR) < 0.01, `row ${row}`);
  const update = wear.publication(false, true)!;
  assert.deepEqual(Object.keys(update.chunks).sort(), ['1,0', '1,1']);
  assert.equal(wear.publication(false, true), undefined, 'consumed');
  for (let n = 0; n < 20; n++) wear.deposit(pass());
  for (let row = 2; row < 19; row++)
    assert.equal(cellsOf(resources)[row * GROUND_WEAR_CELLS], MAX_GROUND_WEAR);
  assert(validGroundWear(resources.groundWear));
});

test('light marks fade away while established tracks stay', () => {
  const resources: { groundWear?: GroundWearChunks } = {};
  const wear = new GroundWear(definition, resources);
  wear.deposit(pass());
  wear.deposit([{ x: -20.25, z: 0.25, dx: 0, dz: 0.2 }]); // A light mark in another chunk.
  for (let n = 0; n < 4; n++) wear.deposit(pass(5.25));
  wear.publication(false, true);
  wear.step(FADE_INTERVAL_TICKS + 1);
  assert.equal(wear.publication(false, true), undefined, 'fading runs on its schedule');
  for (let tick = 1; tick <= PASS_WEAR + 1; tick++) wear.step(tick * FADE_INTERVAL_TICKS);
  const cells = cellsOf(resources);
  assert(Object.keys(cells).length > 15, 'the established lane remains');
  assert(Object.keys(cells).every((index) => Number(index) % GROUND_WEAR_CELLS === 10));
  assert(Object.values(cells).every((value) => value >= ESTABLISHED_WEAR - PASS_WEAR - 1));
  const update = wear.publication(false, true)!;
  assert.equal(update.chunks['0,1'], null, 'the faded chunk is released');
  assert.equal(resources.groundWear?.['0,1'], undefined);
});

test('a mark that fades to nothing is removed, never kept as zero wear', () => {
  const resources: { groundWear?: GroundWearChunks } = {
    groundWear: { '0,0': { '1': 1.001, '2': 1.004, '3': 1.006, '4': 2 }, '1,0': { '5': 1.004 } },
  };
  const wear = new GroundWear(definition, resources);
  wear.step(FADE_INTERVAL_TICKS);
  assert.deepEqual(resources.groundWear, { '0,0': { '3': 0.01, '4': 1 } });
  assert.equal(wear.publication(false, true)!.chunks['1,0'], null);
});

test('zero wear from an earlier version loads and clears at the next fade', () => {
  const resources = { groundWear: { '0,0': { '1': 0, '2': 50 } } };
  assert(validGroundWear(resources.groundWear));
  new GroundWear(definition, resources).step(FADE_INTERVAL_TICKS);
  assert.deepEqual(resources.groundWear, { '0,0': { '2': 50 } });
});

test('saved wear is validated', () => {
  assert(validGroundWear({ '0,0': { '5': 12.5 } }));
  for (const value of [
    [],
    { x: {} },
    { '0,0': { '-1': 1 } },
    { '0,0': { [GROUND_WEAR_CELLS * GROUND_WEAR_CELLS]: 1 } },
    { '0,0': { '1': -0.01 } },
    { '0,0': { '1': MAX_GROUND_WEAR + 1 } },
    { '0,0': { '1': '4' } },
  ])
    assert(!validGroundWear(value), JSON.stringify(value));
});

test('diagonal travel credits wear by the length crossed in each cell', () => {
  const resources: { groundWear?: GroundWearChunks } = {};
  const wear = new GroundWear(definition, resources);
  const step = 0.37;
  wear.deposit(
    Array.from({ length: 20 }, (_, n) => ({
      x: 1.1 + (n + 1) * step,
      z: 2.3 + (n + 1) * step,
      dx: step,
      dz: step,
    })),
  );
  const total = Object.values(cellsOf(resources)).reduce((sum, value) => sum + value, 0);
  const expected = (PASS_WEAR * 20 * step * Math.SQRT2) / 0.5;
  assert(Math.abs(total - expected) < 0.5, `${total} vs ${expected}`);
});
