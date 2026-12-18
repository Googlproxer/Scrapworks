import type { MachineAlert } from '@contracts/factory';
import { ALERT_SETTLE_TICKS, NO_PROBLEMS, settleProblems } from './settled-problems';

const blocked: MachineAlert = { id: 'recycler-1', buildingId: 'recycler', status: 'blocked' };

describe('settleProblems', () => {
  it('counts problems that exist when a world is first observed', () => {
    expect(settleProblems(NO_PROBLEMS, [blocked], 500).settled).toEqual([blocked]);
  });

  it('waits for a new problem to persist before counting it', () => {
    const quiet = settleProblems(NO_PROBLEMS, [], 0);
    const seen = settleProblems(quiet, [blocked], 10);
    expect(seen.settled).toEqual([]);
    expect(settleProblems(seen, [blocked], 10 + ALERT_SETTLE_TICKS - 1).settled).toEqual([]);
    expect(settleProblems(seen, [blocked], 10 + ALERT_SETTLE_TICKS).settled).toEqual([blocked]);
  });

  it('restarts the wait when the status changes and drops recovered machines at once', () => {
    const settled = settleProblems(NO_PROBLEMS, [blocked], 0);
    const starved = { ...blocked, status: 'missing-input' } as const;
    expect(settleProblems(settled, [starved], 1).settled).toEqual([]);
    expect(settleProblems(settled, [], 1).settled).toEqual([]);
  });
});
