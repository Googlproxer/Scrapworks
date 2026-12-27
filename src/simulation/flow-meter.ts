import type { WaterFlow } from '@contracts/environment';

/** Averages the water that crosses one building's ports over the last second. */
export class FlowMeter {
  private readonly ticks: WaterFlow[] = [];
  private readonly capacity: number;

  public constructor(private readonly stepSeconds: number) {
    this.capacity = Math.max(1, Math.round(1 / stepSeconds));
  }

  /** Add the litres of one tick. */
  public record(litres: WaterFlow): void {
    this.ticks.push(litres);
    if (this.ticks.length > this.capacity) this.ticks.shift();
  }

  /** Litres a second. A new meter averages the ticks it has seen. */
  public get rate(): WaterFlow {
    const seconds = this.ticks.length * this.stepSeconds;

    const average = (side: keyof WaterFlow) =>
      seconds ? this.ticks.reduce((litres, tick) => litres + tick[side], 0) / seconds : 0;

    return { in: average('in'), out: average('out') };
  }
}
