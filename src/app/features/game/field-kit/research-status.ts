import type { OpeningTechnology } from '@content/opening';
import type { WorldView } from '@contracts/world';
import { researchPrerequisitesMet } from '@core/research-prerequisites';
import { ITEM_NAMES } from '@content/opening';

export function activeResearchStatus(
  world: WorldView | null,
  technology: OpeningTechnology,
): string {
  const opening = world?.opening;
  if (!opening) return 'Waiting for Field Research';
  if (!researchPrerequisitesMet(technology, opening.ledgers)) return 'Waiting for prerequisites';
  const ledger = opening.ledgers[technology.id];
  const work = opening.observations?.researchWork;
  if (work?.technology === technology.id) {
    if (work.field && work.lab) return 'Field Research and lab work in progress';
    if (work.lab) return 'Lab work in progress';
    if (work.field) return 'Field Research in progress';
  }
  if (!opening.state.fieldEnabled) return 'Field contributions paused';
  const cost = technology.costs.find(
    ({ item, quantity }) => (ledger?.consumed[item] ?? 0) < quantity && !world!.inventory[item],
  );
  return cost
    ? `Next payment needs 1 ${ITEM_NAMES[cost.item] ?? cost.item}`
    : 'Ready for Field Research';
}
