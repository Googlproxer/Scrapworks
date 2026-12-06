import type {
  GridCell,
  PlacementResult,
  QuarterTurn,
  WorldDefinition,
  WorldView,
} from '@contracts/world';
import { MACHINERY_SPATIAL } from '@content/machinery-spatial';
import { PLACEMENT_REACH } from './world-rules';
import { ConstructionIndex } from './construction';
import { validateIndexedPlacement } from './factory-placement';

export { PLACEMENT_REACH } from './world-rules';

export const TEST_BUILDING_FOOTPRINT = MACHINERY_SPATIAL['test-building'].footprint;

export function validatePlacement(
  definition: WorldDefinition,
  view: WorldView,
  cell: GridCell,
  rotation: QuarterTurn,
  developerFixture = false,
  index = new ConstructionIndex(definition, view.buildings),
): PlacementResult {
  const site = validateIndexedPlacement(
    index,
    view.player,
    'test-building',
    cell,
    rotation,
    (id) => view.deposits.some((deposit) => deposit.id === id && deposit.quantity > 0),
    PLACEMENT_REACH,
  );
  return site.valid && !developerFixture ? { ...site, valid: false, reason: 'unavailable' } : site;
}
