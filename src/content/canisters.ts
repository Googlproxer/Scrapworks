import type { ItemStack } from '../contracts/simulation';

/** An empty canister. A filled one is an item of its own for each fluid, so stacks stay plain. */
export const CANISTER = 'canister';

export const WATER_CANISTER = 'water-canister';

/** Provisional playtest values. */
export const CANNING_SETTINGS = Object.freeze({
  /** What one canister holds. */
  litres: 100,
  /** To fill or empty one at full power. */
  seconds: 10,
});

/** The recipe ID of a canning station's job. The station picks it from the canisters it is given. */
export type CanningJobId = 'fill-canister' | 'empty-canister';

export interface CanningJob {
  readonly id: CanningJobId;
  readonly seconds: number;
  readonly inputs: readonly ItemStack[];
  readonly outputs: readonly ItemStack[];
}

const swap = (id: CanningJobId, from: string, to: string): CanningJob => ({
  id,
  seconds: CANNING_SETTINGS.seconds,
  inputs: [{ item: from, quantity: 1 }],
  outputs: [{ item: to, quantity: 1 }],
});

export const CANNING_JOBS: readonly CanningJob[] = [
  swap('fill-canister', CANISTER, WATER_CANISTER),
  swap('empty-canister', WATER_CANISTER, CANISTER),
];

export const canningJob = (id: string | undefined): CanningJob | undefined =>
  CANNING_JOBS.find((job) => job.id === id);
