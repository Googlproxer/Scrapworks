import { expect, test } from 'vitest';
import type { WorldDefinition } from '../contracts/world';
import { landSample, surroundingHeight, terrainProfile } from './land-ecology';

/** 512 m square, with a height for every 2 m sample. */
function land(height: (x: number, z: number) => number): WorldDefinition {
  const elevation = Array.from({ length: 64 }, (_, patch) => {
    const column = patch % 8,
      row = Math.floor(patch / 8);
    const heights = Array.from({ length: 33 * 33 }, (_, i) =>
      height(column * 64 + (i % 33) * 2 - 256, row * 64 + Math.floor(i / 33) * 2 - 256),
    );
    return { column, row, columns: 32, rows: 32, heights };
  });
  return {
    version: 2,
    id: 'ecology',
    grid: { origin: { x: -256, z: -256 }, columns: 256, rows: 256, metresPerCell: 2 },
    landscape: { defaultElevation: 6, elevationSpacing: 2, elevation, water: [] },
    terrain: [],
    spawn: { x: 0, y: 6, z: 0 },
    deposits: [],
    blockers: [],
  };
}

const habitat = (world: WorldDefinition, x: number, z: number) =>
  landSample(world, { column: Math.floor((x + 256) / 4), row: Math.floor((z + 256) / 4) })?.habitat;

/** A hill with gentle sides, `rise` metres tall and 120 m across. */
const hill =
  (rise: number, base = 6) =>
  (x: number, z: number) =>
    base + (rise * (1 + Math.cos(Math.PI * Math.min(1, Math.hypot(x, z) / 60)))) / 2;

test('a level plain is valley at any elevation', () => {
  for (const elevation of [0, 6, 27, 80]) {
    const plain = land(() => elevation);
    expect(surroundingHeight(plain, 13, -40)).toBeCloseTo(elevation);
    expect(habitat(plain, 0, 0)).toBe('valley');
    expect(habitat(plain, -255, 255)).toBe('valley');
  }
});

test('ground well above its surroundings is highland, however high the map sits', () => {
  for (const base of [6, 40]) {
    const tall = land(hill(12, base));
    expect(habitat(tall, 0, 0)).toBe('highland');
    expect(habitat(tall, 200, 200)).toBe('valley');
    expect(habitat(land(hill(5, base)), 0, 0)).toBe('valley');
  }
  expect(terrainProfile(land(hill(12)), 0, 0).rock).toBeCloseTo(
    terrainProfile(land(hill(12, 40)), 0, 0).rock,
  );
});

test('a broad plateau and a hollow are valley, and the cliff between them is highland', () => {
  // 30 m up over a 20 m wide cliff at x = 0.
  const step = land((x) => 6 + 30 * Math.max(0, Math.min(1, (x + 10) / 20)));
  expect(habitat(step, 150, 0)).toBe('valley');
  expect(habitat(step, -20, 0)).toBe('valley');
  expect(habitat(step, 0, 0)).toBe('highland');
  expect(habitat(step, 20, 0)).toBe('highland');
});

test('a slope of 32 degrees is rocky by itself, and a gentle one is not', () => {
  const slope = (degrees: number) => land((x) => 200 + x * Math.tan((degrees * Math.PI) / 180));

  expect(habitat(slope(33), 0, 0)).toBe('highland');
  expect(habitat(slope(20), 0, 0)).toBe('valley');
});
