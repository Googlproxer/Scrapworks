import type { WeatherKind, WeatherState } from '@contracts/environment';
import { ENVIRONMENT_SETTINGS } from '@content/environment';
import { dayClock } from '@content/factory';

export const WEATHER_NAMES: Readonly<Record<WeatherKind, string>> = {
  clear: 'Clear',
  rain: 'Rain',
  dunkelflaute: 'Dunkelflaute',
};

export interface WeatherLabel {
  readonly kind: WeatherKind;
  readonly name: string;
  /** Short forecast or end time on the day clock, or an empty string when nothing is forecast. */
  readonly detail: string;
}

export function clockTime(tick: number): string {
  const clock = dayClock(tick);
  return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`;
}

/** Current weather plus what the in-game forecast already reveals, in day-clock times. */
export function weatherLabel(weather: Readonly<WeatherState>, tick: number): WeatherLabel {
  if (weather.kind !== 'clear' && tick < weather.endTick)
    return {
      kind: weather.kind,
      name: WEATHER_NAMES[weather.kind],
      detail: `Until ${clockTime(weather.endTick)}`,
    };
  if (weather.nextTick - tick <= ENVIRONMENT_SETTINGS.forecastLeadTicks && weather.nextTick > tick)
    return {
      kind: 'clear',
      name: WEATHER_NAMES.clear,
      detail: `${WEATHER_NAMES[weather.nextKind]} at ${clockTime(weather.nextTick)}`,
    };
  return { kind: 'clear', name: WEATHER_NAMES.clear, detail: '' };
}
