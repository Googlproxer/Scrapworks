import assert from 'node:assert/strict';
import { test } from 'vitest';
import { dayClock, FACTORY_SETTINGS, renewableFactors } from './factory';

const ticksPerSecond = 20;
const ticksPerHour = (FACTORY_SETTINGS.daySeconds * ticksPerSecond) / 24;

test('a new game starts at noon on day one, when solar output peaks', () => {
  assert.deepEqual(dayClock(0), { day: 1, hour: 12, minute: 0, daytime: true });
  assert.equal(renewableFactors(0).daylight, 1);
});

test('solar output is positive only between sunrise and sunset on the clock', () => {
  for (let tick = 0; tick < FACTORY_SETTINGS.daySeconds * ticksPerSecond * 2; tick += 7) {
    const clock = dayClock(tick);
    const daylight = renewableFactors(tick).daylight;
    if (daylight > 1e-9) assert.ok(clock.daytime, `daylight at ${clock.hour}:${clock.minute}`);
    if (!clock.daytime) assert.ok(daylight < 1e-9, `night output at ${clock.hour}:${clock.minute}`);
  }
});

test('sunset, midnight and the next sunrise fall on the expected hours and days', () => {
  assert.deepEqual(dayClock(6 * ticksPerHour), { day: 1, hour: 18, minute: 0, daytime: false });
  assert.deepEqual(dayClock(12 * ticksPerHour), { day: 2, hour: 0, minute: 0, daytime: false });
  assert.deepEqual(dayClock(18 * ticksPerHour), { day: 2, hour: 6, minute: 0, daytime: true });
});
