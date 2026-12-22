import assert from 'node:assert/strict';
import { test } from 'vitest';
import { packData, unpackData } from './packed-data';

const roundTrip = (value: unknown) => unpackData(packData(value));

test('every plain value returns exactly, including signed zero, long numbers and lookalike IDs', () => {
  const values = [
    null,
    true,
    false,
    0,
    -0,
    1,
    111,
    112,
    -1,
    2 ** 31,
    2 ** 48,
    -(2 ** 48) + 1,
    Number.MAX_SAFE_INTEGER,
    0.5,
    -8.5,
    2 ** 20 + 0.5,
    0.1,
    Math.fround(0.1),
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    '',
    '0',
    '7',
    '007',
    'belt',
    'belt-',
    'belt-0',
    'belt-00',
    'belt-1',
    'belt-01',
    'belt-1',
    'belt-12345678901234567890',
    'belt-000000000000000000001',
    'é-9',
    '😀',
    '\ufeffmark',
    [],
    {},
    [[], {}, [{}]],
  ];
  for (const value of values) assert.deepStrictEqual(roundTrip(value), value);
  assert.deepStrictEqual(roundTrip(values), values);
  const bytes = Uint8Array.of(0, 128, 255);
  assert.deepStrictEqual(roundTrip({ bytes, again: bytes }), { bytes, again: bytes });
});

test('records keep their field order, and lookup tables and many layouts stay exact', () => {
  const records = [
    { a: 1, b: 2 },
    { b: 1, a: 2 },
    { a: 1 },
    { a: 1, b: { a: 1, b: 2 } },
    Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`cell-${index}`, index / 4])),
    ...Array.from({ length: 5000 }, (_, index) => ({ [`field ${index} x`]: index })),
    { a: 3, b: 4 },
  ];
  const copy = roundTrip(records) as typeof records;
  assert.deepStrictEqual(copy, records);
  assert.deepEqual(
    copy.map((record) => Object.keys(record)),
    records.map((record) => Object.keys(record)),
  );
});

test('random nested data returns exactly', () => {
  let state = 7;

  const random = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % limit;
  };

  const make = (depth: number): unknown => {
    switch (random(depth > 4 ? 6 : 8)) {
      case 0:
        return random(1000) - 500;
      case 1:
        return (random(1_000_000) - 500_000) / 7;
      case 2:
        return `building-${random(400)}`;
      case 3:
        return ['idle', 'moving', 'blocked'][random(3)];
      case 4:
        return random(2) === 1;
      case 5:
        return null;
      case 6:
        return Array.from({ length: random(6) }, () => make(depth + 1));
      default:
        return Object.fromEntries(
          Array.from({ length: random(6) }, () => [`k${random(12)}`, make(depth + 1)]),
        );
    }
  };

  for (let run = 0; run < 300; run++) {
    const value = make(0);
    assert.deepStrictEqual(roundTrip(value), value);
  }
});

test('data that would not return exactly is refused when it is packed', () => {
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  for (const value of [
    NaN,
    Infinity,
    undefined,
    { missing: undefined },
    10n,
    () => 0,
    new Map(),
    new Date(0),
    '\ud800',
    JSON.parse('{"__proto__": 1}') as unknown,
    cyclic,
  ])
    assert.throws(() => packData(value));
});

test('damaged bytes throw or give plain data, and never allocate beyond their size', () => {
  const source = {
    list: Array.from({ length: 30 }, (_, index) => ({ id: `belt-${index}`, x: index + 0.5 })),
    text: 'plate',
  };
  const bytes = packData(source);
  for (let length = 0; length < bytes.length; length++)
    assert.throws(() => unpackData(bytes.slice(0, length)));
  assert.throws(() => unpackData(Uint8Array.of(...bytes, 0)), /trailing/);
  for (let index = 0; index < bytes.length; index++)
    for (const value of [0, 11, 14, 127, 128, 255]) {
      const damaged = bytes.slice();
      damaged[index] = value;
      try {
        packData(unpackData(damaged));
      } catch (error) {
        assert(error instanceof Error);
      }
    }
  // A list that claims 2^40 members in a few bytes.
  assert.throws(() => unpackData(Uint8Array.of(11, 128, 128, 128, 128, 128, 32)), /ends early/);
  // One record layout named `__proto__`.
  const name = new TextEncoder().encode('__proto__');
  assert.throws(() => unpackData(Uint8Array.of(12, 1, name.length, ...name, 0)), /field/);
});
