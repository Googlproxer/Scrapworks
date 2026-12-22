import { OBJECT_SAVE_SCHEMA, SAVE_SCHEMA } from '@contracts/save';
import { packObjectSave } from './object-saves';

export interface EnvelopeMigration {
  readonly from: number;
  readonly to: number;
  readonly migrate: (envelope: unknown) => unknown;
}

const STEPS: readonly EnvelopeMigration[] = [
  { from: OBJECT_SAVE_SCHEMA, to: SAVE_SCHEMA, migrate: packObjectSave },
];

/** Pure sequential pipeline. Schema 2 is the oldest supported format; schema 1 is deliberately unsupported. */
export function migrateEnvelope(
  input: unknown,
  baseline: number = OBJECT_SAVE_SCHEMA,
  current: number = SAVE_SCHEMA,
  steps: readonly EnvelopeMigration[] = STEPS,
): unknown {
  const version = (value: unknown): number => {
    if (
      !value ||
      typeof value !== 'object' ||
      !('schema' in value) ||
      !Number.isSafeInteger(value.schema)
    )
      throw new Error('Invalid save envelope schema.');
    return Number(value.schema);
  };

  let schema = version(input);
  if (schema < baseline)
    throw new Error(
      'This pre-M9 save is unsupported. Compatibility starts with Milestone 9. Delete it deliberately or start a New Game.',
    );
  if (schema > current)
    throw new Error(
      'This save uses a newer unsupported format. Open it with a compatible Scrapworks version.',
    );
  // Each step returns a new envelope and must not change the one it was given.
  let candidate: unknown = input;
  while (schema < current) {
    const matches = steps.filter((step) => step.from === schema && step.to === schema + 1);
    if (matches.length !== 1) throw new Error('No supported sequential save migration exists.');
    candidate = matches[0].migrate(candidate);
    if (version(candidate) !== schema + 1)
      throw new Error('Save migration produced an invalid version.');
    schema++;
  }
  return candidate;
}
