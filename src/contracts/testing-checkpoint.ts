export const TESTING_CHECKPOINT_IDS = ['first-factory', 'sorting-labs', 'restoration'] as const;

export type TestingCheckpointId = (typeof TESTING_CHECKPOINT_IDS)[number];

export function isTestingCheckpointId(value: unknown): value is TestingCheckpointId {
  return TESTING_CHECKPOINT_IDS.some((id) => id === value);
}
