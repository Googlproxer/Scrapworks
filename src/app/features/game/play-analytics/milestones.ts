import { CANISTER, WATER_CANISTER } from '@content/canisters';
import type { WorldView } from '@contracts/world';
import type { PlaceableKind } from '@contracts/factory';
import type { Milestone } from '../../../shared/analytics/analytics-events';

type Rule = (world: WorldView) => boolean;

const researched =
  (...technologies: readonly string[]): Rule =>
  (world) =>
    technologies.every((technology) => world.research.includes(technology));

const placed =
  (...kinds: readonly PlaceableKind[]): Rule =>
  (world) =>
    world.buildings.some(({ buildingId }) => (kinds as readonly string[]).includes(buildingId));

const made =
  (item: string): Rule =>
  (world) =>
    (world.productionTotals[item] ?? 0) > 0;

/** Land is being restored while this machine stands; the world does not say which one did it. */
const restoring =
  (kind: PlaceableKind): Rule =>
  (world) =>
    (world.factory?.environment?.restorationRate ?? 0) > 0 && placed(kind)(world);

/**
 * How each milestone is recognised, in the order most players reach them. A rule is asked about
 * once a second until it first holds, so it may look at every building but must stay cheap.
 */
export const MILESTONE_RULES: Readonly<Record<Milestone, Rule>> = {
  first_scrap: (world) => (world.opening?.extracted['scrap'] ?? 0) > 0,
  prybar_made: made('prybar'),
  recovery_researched: researched('material-recovery'),
  parts_researched: researched('mechanical-assembly', 'electrical-assembly'),
  minifab_made: (world) => !!world.opening?.state.minifab.owned,
  power_placed: placed('solar-panel', 'wind-turbine'),
  extractor_running: (world) => !!world.factory?.opening?.extractedScrap,
  recycler_running: ({ factory }) =>
    !!factory?.opening?.recycledDeliveredScrap || !!factory?.opening?.resumedWorkingLine,
  fabricator_placed: placed('basic-fabricator'),
  research_kit_made: made('research-kit'),
  lab_running: (world) => !!world.opening?.observations?.researchWork?.lab,
  water_researched: researched('water-treatment'),
  greenhouse_researched: researched('greenhouse'),
  greenhouse_placed: placed('greenhouse'),
  // Air scrubbers restore land too, but need a greenhouse's research first.
  greenhouse_running: restoring('greenhouse'),
  land_restored: ({ factory }) => (factory?.environment?.landscapeHealth?.restoredArea ?? 0) > 0,
  buggy_placed: (world) => !!world.vehicles?.length,
  heated_greenhouse_researched: researched('heated-greenhouse'),
  heated_greenhouse_running: restoring('heated-greenhouse'),
  depot_storage_placed: placed('depot-storage'),
  deep_extractor_placed: placed('deep-extractor'),
  canister_made: made(CANISTER),
  // Filling one takes a canning station, and it has to pass through the bag to go anywhere.
  canister_filled: ({ inventory }) => (inventory[WATER_CANISTER] ?? 0) > 0,
  ceramic_made: made('ceramic'),
  nursery_placed: placed('nursery'),
  seedling_tray_made: made('seedling-tray'),
  ecology_kit_made: made('ecology-kit'),
  glasshouse_researched: researched('glasshouse'),
  glass_made: made('glass'),
  glasshouse_running: restoring('glasshouse'),
};
