import type { OpeningTechnology } from '@content/opening';

type Unlocks = Readonly<Record<string, { readonly unlocked: boolean } | undefined>>;

/** Availability depends on completed technologies, never stock, history or queued ancestors. */
export function researchPrerequisitesMet(
  technology: Pick<OpeningTechnology, 'requires'>,
  ledgers: Unlocks,
): boolean {
  return technology.requires.every((id) => ledgers[id]?.unlocked === true);
}

/** Look ahead only for planning, never for research execution. */
export function validResearchQueue(
  queue: readonly string[],
  technologies: readonly OpeningTechnology[],
  ledgers: Unlocks,
): boolean {
  const earlier = new Set<string>();
  for (const id of queue) {
    const technology = technologies.find((entry) => entry.id === id);
    if (
      !technology ||
      ledgers[id]?.unlocked ||
      earlier.has(id) ||
      !technology.requires.every((required) => ledgers[required]?.unlocked || earlier.has(required))
    )
      return false;
    earlier.add(id);
  }
  return true;
}

/** Order is already valid. Removing one entry can invalidate later entries transitively. */
export function researchRemovalGroup(
  id: string,
  queue: readonly string[],
  technologies: readonly OpeningTechnology[],
  ledgers: Unlocks,
): readonly string[] {
  if (!queue.includes(id)) return [];
  const removed = new Set([id]);
  for (const entry of queue) {
    const technology = technologies.find((technology) => technology.id === entry);
    if (
      technology?.requires.some((required) => !ledgers[required]?.unlocked && removed.has(required))
    )
      removed.add(entry);
  }
  return [...removed];
}
