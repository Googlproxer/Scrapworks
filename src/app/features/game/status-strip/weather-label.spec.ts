import type { WeatherState } from '@contracts/environment';
import { ENVIRONMENT_SETTINGS } from '@content/environment';
import { clockTime, weatherLabel } from './weather-label';

const base: WeatherState = {
  random: 1,
  kind: 'clear',
  endTick: 0,
  nextKind: 'rain',
  nextTick: 4000,
  nextDuration: 1000,
};

describe('weatherLabel', () => {
  it('keeps distant weather hidden until the forecast lead time', () => {
    expect(weatherLabel(base, 0)).toEqual({ kind: 'clear', name: 'Clear', detail: '' });
    const tick = base.nextTick - ENVIRONMENT_SETTINGS.forecastLeadTicks;
    expect(weatherLabel(base, tick).detail).toBe(`Rain at ${clockTime(base.nextTick)}`);
  });

  it('shows when current weather ends on the day clock', () => {
    const rain = { ...base, kind: 'dunkelflaute' as const, endTick: 5000 };
    expect(weatherLabel(rain, 4500)).toEqual({
      kind: 'dunkelflaute',
      name: 'Dunkelflaute',
      detail: `Until ${clockTime(5000)}`,
    });
  });

  it('formats clock times with two-digit hours and minutes', () => {
    expect(clockTime(0)).toBe('12:00');
  });
});
