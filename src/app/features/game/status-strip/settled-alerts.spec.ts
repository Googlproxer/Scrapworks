import type { MachineAlert } from '@contracts/factory';
import { ALERT_SETTLE_TICKS, NO_ALERTS, settleAlerts } from './settled-alerts';

const blocked: MachineAlert = { id: 'recycler-1', buildingId: 'recycler', status: 'blocked' };

describe('settleAlerts', () => {
  it('counts problems that exist when a world is first observed', () => {
    expect(settleAlerts(NO_ALERTS, [blocked], 500).settled).toEqual([blocked]);
  });

  it('waits for a new problem to persist before counting it', () => {
    const quiet = settleAlerts(NO_ALERTS, [], 0);
    const seen = settleAlerts(quiet, [blocked], 10);
    expect(seen.settled).toEqual([]);
    expect(settleAlerts(seen, [blocked], 10 + ALERT_SETTLE_TICKS - 1).settled).toEqual([]);
    expect(settleAlerts(seen, [blocked], 10 + ALERT_SETTLE_TICKS).settled).toEqual([blocked]);
  });

  it('restarts the wait when the status changes and drops recovered machines at once', () => {
    const settled = settleAlerts(NO_ALERTS, [blocked], 0);
    const starved = { ...blocked, status: 'missing-input' } as const;
    expect(settleAlerts(settled, [starved], 1).settled).toEqual([]);
    expect(settleAlerts(settled, [], 1).settled).toEqual([]);
  });
});
