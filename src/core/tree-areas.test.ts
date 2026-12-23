import { expect, test } from 'vitest';
import { assertTreeAreas, hasTreeAreas, treeAreaMap } from './tree-areas';

test('painted tiles map to world positions from the south-west origin', () => {
  const source = { columns: 4, rows: 2, runs: '1n2f1m3n1p' };
  assertTreeAreas(source, 4, 2);
  const areas = treeAreaMap(source, { x: -4, z: -2 });
  expect(areas.at(-3.9, -1)).toBeUndefined();
  expect(areas.at(-2, -1)).toBe('forest');
  expect(areas.at(1.99, -0.01)).toBe('forest');
  expect(areas.at(2, -1)).toBe('meadow');
  expect(areas.at(-2, 0)).toBeUndefined();
  expect(areas.at(3, 1)).toBe('path');
  for (const [x, z] of [
    [-4.1, 0],
    [4, 0],
    [0, -2.1],
    [0, 2],
  ])
    expect(areas.at(x, z)).toBeUndefined();
});

test('rejects malformed runs and areas painted for another terrain size', () => {
  for (const runs of ['', '8', '7n1x', '0n8f', '8n ', 5, undefined])
    expect(() => assertTreeAreas({ columns: 4, rows: 2, runs }, 4, 2)).toThrow('painted tiles');
  expect(() => assertTreeAreas(null, 4, 2)).toThrow('painted tiles');
  expect(() => assertTreeAreas({ columns: 4, rows: 2, runs: '7n' }, 4, 2)).toThrow('4 × 2');
  expect(() => assertTreeAreas({ columns: 2, rows: 4, runs: '8n' }, 4, 2)).toThrow('4 × 2');
});

test('an unpainted map has no areas', () => {
  expect(hasTreeAreas({ columns: 4, rows: 2, runs: '8n' })).toBe(false);
  expect(hasTreeAreas({ columns: 4, rows: 2, runs: '7n1m' })).toBe(true);
});
