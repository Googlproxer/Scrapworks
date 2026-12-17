import type { MachineAlert } from '@contracts/factory';

/** Five simulation seconds at 20 Hz: short gaps between deliveries are not alerts. */
export const ALERT_SETTLE_TICKS = 100;

export interface SettledAlerts {
  /** Tick at which each current alert's status was first seen. */
  readonly since: ReadonlyMap<string, { readonly status: string; readonly tick: number }>;
  /** Alerts that have kept the same status for at least the settle time. */
  readonly settled: readonly MachineAlert[];
  /** False until a world has been observed; problems present on load count at once. */
  readonly primed: boolean;
}

export const NO_ALERTS: SettledAlerts = { since: new Map(), settled: [], primed: false };

/**
 * Keeps the HUD alert count steady: a machine only counts once its problem has
 * lasted long enough to need the player, and recovering machines drop out at once.
 */
export function settleAlerts(
  previous: SettledAlerts,
  alerts: readonly MachineAlert[],
  tick: number,
  settleTicks = ALERT_SETTLE_TICKS,
): SettledAlerts {
  const since = new Map<string, { status: string; tick: number }>();
  const settled: MachineAlert[] = [];
  for (const alert of alerts) {
    const seen = previous.since.get(alert.id);
    const first =
      seen && seen.status === alert.status && seen.tick <= tick
        ? seen.tick
        : previous.primed
          ? tick
          : tick - settleTicks;
    since.set(alert.id, { status: alert.status, tick: first });
    if (tick - first >= settleTicks) settled.push(alert);
  }
  return { since, settled, primed: true };
}
