import {
  ENVIRONMENT_SETTINGS as settings,
  GREENHOUSES,
  fluidPorts,
  isGreenhouse,
  isPipe,
} from '@content/environment';
import type { WaterFlow } from '@contracts/environment';

/** Slower than this reads as 0.00 L/s. */
const STILL = 0.005;

/** One flow meter in a water building's window. */
export interface FlowLine {
  readonly side: 'in' | 'out' | 'through';
  readonly label: string;
  /** Litres a second. */
  readonly rate: number;
  /** The rate that fills the meter: what the building works at, or what one pipe carries. */
  readonly full: number;
  readonly moving: boolean;
}

export const isFlowing = (flow: WaterFlow | undefined): boolean =>
  !!flow && Math.max(flow.in, flow.out) >= STILL;

function workingRate(kind: string): number {
  if (isGreenhouse(kind)) return GREENHOUSES[kind].water;
  switch (kind) {
    case 'water-pump':
      return settings.pumpRate;
    case 'water-treatment':
      return settings.treatmentRate;
    case 'water-return':
      return settings.returnRate;
    case 'coal-generator':
      return settings.coalWatts * settings.coalWaterPerJoule;
    default:
      return settings.pipeRate;
  }
}

/** A building shows the sides that water can cross. A pipe passes on what it takes, so it has one. */
export function flowLines(kind: string, flow: WaterFlow = { in: 0, out: 0 }): readonly FlowLine[] {
  const full = workingRate(kind);

  const line = (side: FlowLine['side'], label: string, rate: number): FlowLine => ({
    side,
    label,
    rate,
    full,
    moving: rate >= STILL,
  });

  if (isPipe(kind)) return [line('through', 'Flow', Math.max(flow.in, flow.out))];
  const { input, output } = fluidPorts(kind);
  return [
    ...(input.length ? [line('in', 'Flow in', flow.in)] : []),
    ...(output.length ? [line('out', 'Flow out', flow.out)] : []),
  ];
}
