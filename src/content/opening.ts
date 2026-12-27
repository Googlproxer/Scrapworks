import type { ContentDefinition, ItemStack } from '../contracts/simulation';
import { equipmentItems, equipmentRecipe, EQUIPMENT_ITEMS, EQUIPMENT_RECIPES } from './factory';
import { BALANCE_TUNING } from '@content/balance-tuning';
import { balanceNumbers, type BalanceTuning } from './balance';
import { ENVIRONMENT_TECHNOLOGIES, REGIONAL_ENERGY_RULES, type EnergyRules } from './environment';
import {
  EQUIPMENT_BLUEPRINTS,
  FIRST_FACTORY_TECHNOLOGIES,
  RESEARCH_KIT_RECIPE,
  RESEARCH_ROADMAP,
  type EquipmentBlueprint,
} from './first-factory';
import { RESOURCE_IDS, RESOURCES } from './resources';
import { SCRAP_BUGGY_BLUEPRINT, SCRAP_BUGGY_TECHNOLOGY } from './vehicles';

export interface OpeningRecipe {
  id: string;
  name: string;
  technology: string;
  inputs: readonly ItemStack[];
  outputs: readonly ItemStack[];
  seconds: number;
  /** Overrides for the personal executors. `seconds` remains industrial work. */
  personalSeconds?: number;
  handcraft: boolean;
  minifab: boolean;
  /** A dedicated process machine. Fabricators never run these recipes. */
  machine?: 'coal-smelter' | 'smelter' | 'nursery';
  /** Litres of clean water that each batch uses up, piped to the machine. */
  water?: number;
}

export interface OpeningTechnology {
  id: string;
  name: string;
  requires: readonly string[];
  costs: readonly ItemStack[];
  seconds: number;
}

const stack = (item: string, quantity: number): ItemStack => ({ item, quantity });

/** Raw resources travel in the bag and buffers like any other item. */
const RESOURCE_ITEMS = Object.fromEntries(
  RESOURCE_IDS.map((id) => [
    id,
    { stackLimit: RESOURCES[id].stackLimit, solidValue: RESOURCES[id].solidValue },
  ]),
);

/** Stable runtime IDs have an explicit authoring-source mapping below. */
export const OPENING_RECIPES: readonly OpeningRecipe[] = [
  {
    id: 'scrap-prybar',
    name: 'Scrap prybar',
    technology: 'improvised-tools',
    inputs: [stack('scrap', 4)],
    outputs: [stack('prybar', 1)],
    seconds: 4,
    handcraft: true,
    minifab: true,
  },
  {
    id: 'metal-plate',
    name: 'Metal plate',
    technology: 'material-recovery',
    inputs: [stack('scrap', 2)],
    outputs: [stack('plate', 1)],
    seconds: 2,
    handcraft: true,
    minifab: true,
  },
  {
    id: 'recovered-wire',
    name: 'Recovered wire',
    technology: 'material-recovery',
    inputs: [stack('scrap', 1)],
    outputs: [stack('wire', 1)],
    seconds: 1,
    handcraft: true,
    minifab: true,
  },
  {
    id: 'mechanical-part',
    name: 'Mechanical part',
    technology: 'mechanical-assembly',
    inputs: [stack('plate', 2)],
    outputs: [stack('mechanical-part', 1)],
    seconds: 4,
    handcraft: true,
    minifab: true,
  },
  {
    id: 'electrical-part',
    name: 'Electrical part',
    technology: 'electrical-assembly',
    inputs: [stack('plate', 1), stack('wire', 2)],
    outputs: [stack('electrical-part', 1)],
    seconds: 6,
    handcraft: true,
    minifab: true,
  },
  {
    id: 'base-minifab',
    name: 'Mini Fabricator',
    technology: 'mini-fabrication',
    inputs: [
      stack('plate', 2),
      stack('wire', 2),
      stack('mechanical-part', 1),
      stack('electrical-part', 1),
    ],
    outputs: [],
    seconds: 12,
    handcraft: true,
    minifab: false,
  },
  RESEARCH_KIT_RECIPE,
  ...EQUIPMENT_RECIPES,
];

export const OPENING_TECHNOLOGIES: readonly OpeningTechnology[] = [
  {
    id: 'improvised-tools',
    name: 'Improvised tools',
    requires: [],
    costs: [stack('scrap', 4)],
    seconds: 6,
  },
  {
    id: 'material-recovery',
    name: 'Material recovery',
    requires: ['improvised-tools'],
    costs: [stack('scrap', 8)],
    seconds: 12,
  },
  {
    id: 'mechanical-assembly',
    name: 'Mechanical assembly',
    requires: ['material-recovery'],
    costs: [stack('plate', 4)],
    seconds: 15,
  },
  {
    id: 'electrical-assembly',
    name: 'Electrical assembly',
    requires: ['material-recovery'],
    costs: [stack('plate', 4), stack('wire', 6)],
    seconds: 20,
  },
  {
    id: 'mini-fabrication',
    name: 'Mini fabrication',
    requires: ['mechanical-assembly', 'electrical-assembly'],
    costs: [stack('mechanical-part', 1), stack('electrical-part', 1)],
    seconds: 12,
  },
  ...FIRST_FACTORY_TECHNOLOGIES,
  ...ENVIRONMENT_TECHNOLOGIES,
];

export const OPENING_CONTENT: ContentDefinition = {
  version: 'modular-grid-1',
  items: {
    ...EQUIPMENT_ITEMS,
    ...RESOURCE_ITEMS,
    plate: { stackLimit: 100, solidValue: 2 },
    wire: { stackLimit: 100, solidValue: 1 },
    'mechanical-part': { stackLimit: 100, solidValue: 4 },
    'electrical-part': { stackLimit: 100, solidValue: 4 },
    prybar: { stackLimit: 1, solidValue: 4 },
    // An unequipped Mini Fabricator travels in the bag; equipping it assembles it again.
    minifab: { stackLimit: 1, solidValue: 14 },
    'research-kit': { stackLimit: 50, solidValue: 8 },
  },
  recipes: Object.fromEntries(OPENING_RECIPES.map((recipe) => [recipe.id, recipe])),
  technologies: OPENING_TECHNOLOGIES.map((technology) => technology.id),
};

export interface OpeningCatalogue {
  readonly content: ContentDefinition;
  readonly recipes: readonly OpeningRecipe[];
  readonly technologies: readonly OpeningTechnology[];
  readonly blueprints: readonly EquipmentBlueprint[];
  /** Coal and pollution balance; omitted for the prototype rules. */
  readonly energy?: EnergyRules;
}

export const LEGACY_OPENING: OpeningCatalogue = {
  content: OPENING_CONTENT,
  recipes: OPENING_RECIPES,
  technologies: OPENING_TECHNOLOGIES,
  blueprints: EQUIPMENT_BLUEPRINTS,
};

const researchBalance: Readonly<Record<string, { seconds: number; costs: readonly ItemStack[] }>> =
  {
    'material-recovery': { seconds: 5, costs: [stack('scrap', 4)] },
    'mechanical-assembly': { seconds: 6, costs: [stack('plate', 2)] },
    'electrical-assembly': { seconds: 8, costs: [stack('plate', 2), stack('wire', 3)] },
    'mini-fabrication': {
      seconds: 5,
      costs: [stack('mechanical-part', 1), stack('electrical-part', 1)],
    },
    'electrical-engineering': {
      seconds: 12,
      costs: [stack('mechanical-part', 1), stack('electrical-part', 1)],
    },
    'solar-power': {
      seconds: 15,
      costs: [stack('plate', 2), stack('wire', 2), stack('electrical-part', 1)],
    },
    'wind-power': {
      seconds: 15,
      costs: [stack('plate', 2), stack('mechanical-part', 1), stack('electrical-part', 1)],
    },
    extraction: { seconds: 12, costs: [stack('plate', 2), stack('mechanical-part', 1)] },
    'mixed-recycling': {
      seconds: 18,
      costs: [stack('plate', 2), stack('mechanical-part', 1), stack('electrical-part', 1)],
    },
    'basic-fabrication': { seconds: 12, costs: [stack('plate', 2), stack('mechanical-part', 1)] },
  };

const beltResearchCosts = [stack('plate', 1), stack('mechanical-part', 1)];
const revisedTechnologies = OPENING_TECHNOLOGIES.flatMap((technology): OpeningTechnology[] => {
  if (technology.id === 'sorting-logistics')
    return [
      {
        id: 'basic-logistics',
        name: 'Basic logistics',
        requires: ['mechanical-assembly'],
        costs: beltResearchCosts,
        seconds: 10,
      },
      {
        ...technology,
        name: 'Sorting logistics',
        requires: ['basic-logistics', ...technology.requires],
      },
    ];
  const balance = researchBalance[technology.id];
  return [balance ? { ...technology, ...balance } : technology];
});

const assemblyBalance: Readonly<Record<string, readonly ItemStack[]>> = {
  'solar-panel': [stack('plate', 2), stack('wire', 2), stack('electrical-part', 1)],
  'wind-turbine': [stack('plate', 2), stack('mechanical-part', 1), stack('electrical-part', 1)],
  extractor: [stack('plate', 2), stack('mechanical-part', 1), stack('electrical-part', 1)],
  recycler: [stack('plate', 3), stack('mechanical-part', 1), stack('electrical-part', 1)],
  'basic-fabricator': [stack('plate', 2), stack('mechanical-part', 1)],
};
const revisedBlueprints = EQUIPMENT_BLUEPRINTS.map((blueprint) => {
  if (blueprint.id === 'conveyor' || blueprint.id === 'item-storage')
    return { ...blueprint, technology: 'basic-logistics' };
  const inputs = assemblyBalance[blueprint.id];
  return inputs ? { ...blueprint, inputs } : blueprint;
});
const personalBalance: Readonly<Record<string, number>> = {
  'metal-plate': 1,
  'recovered-wire': 0.5,
  'mechanical-part': 2,
  'electrical-part': 3,
  'base-minifab': 6,
};
const revisedRecipes = OPENING_RECIPES.map((recipe) => {
  const blueprint = revisedBlueprints.find((entry) => `assemble-${entry.id}` === recipe.id);
  if (blueprint && assemblyBalance[blueprint.id])
    return { ...recipe, inputs: blueprint.inputs, personalSeconds: 6 };
  if (blueprint && blueprint.technology !== recipe.technology)
    return { ...recipe, technology: blueprint.technology };
  const seconds = personalBalance[recipe.id];
  return seconds === undefined ? recipe : { ...recipe, personalSeconds: seconds };
});

export const REVISED_OPENING: OpeningCatalogue = {
  content: {
    version: 'opening-progression-1',
    items: { ...OPENING_CONTENT.items, ...equipmentItems(revisedBlueprints) },
    recipes: Object.fromEntries(revisedRecipes.map((recipe) => [recipe.id, recipe])),
    technologies: revisedTechnologies.map((technology) => technology.id),
  },
  recipes: revisedRecipes,
  technologies: revisedTechnologies,
  blueprints: revisedBlueprints,
};

/**
 * Regional progression: coal powers the mid game and is the carbon in smelted steel. A coal-fired
 * Smelter comes first: it makes more but burns extra coal and pollutes. The Advanced Fabricator
 * makes the Survey kit from parts that need copper from the outskirts, and Survey kits pay for the
 * cleaner Electric Smelter.
 */
const COAL_SMELTER_BLUEPRINT: EquipmentBlueprint = {
  id: 'coal-smelter',
  name: 'Coal-fired Smelter',
  technology: 'ore-smelting',
  inputs: [stack('plate', 8), stack('mechanical-part', 2)],
};
const SMELTER_BLUEPRINT: EquipmentBlueprint = {
  id: 'smelter',
  name: 'Electric Smelter',
  technology: 'electric-smelting',
  inputs: [
    stack('plate', 6),
    stack('mechanical-part', 2),
    stack('electrical-part', 2),
    stack('circuit-board', 2),
  ],
};
const ADVANCED_FABRICATOR_BLUEPRINT: EquipmentBlueprint = {
  id: 'advanced-fabricator',
  name: 'Advanced Fabricator',
  technology: 'advanced-fabrication',
  inputs: [stack('plate', 8), stack('mechanical-part', 4), stack('electrical-part', 4)],
};
const POWER_PYLON_BLUEPRINT: EquipmentBlueprint = {
  id: 'power-pylon',
  name: 'Power pylon',
  technology: 'power-pylons',
  inputs: [stack('plate', 4), stack('mechanical-part', 1)],
};
/** The second greenhouse. Copper pipes warm its beds, so it needs a resource from further out. */
const HEATED_GREENHOUSE_BLUEPRINT: EquipmentBlueprint = {
  id: 'heated-greenhouse',
  name: 'Heated greenhouse',
  technology: 'heated-greenhouse',
  inputs: [
    stack('frame', 4),
    stack('mechanical-part', 4),
    stack('copper-coil', 8),
    stack('circuit-board', 2),
  ],
};
/** The third greenhouse. Its panes come from silica, which only restored land gives up. */
const GLASSHOUSE_BLUEPRINT: EquipmentBlueprint = {
  id: 'glasshouse',
  name: 'Glasshouse',
  technology: 'glasshouse',
  inputs: [stack('frame', 8), stack('glass', 24), stack('gearbox', 4), stack('circuit-board', 4)],
};
/** The second extractor. Its drill needs copper, so it follows the first trip to the outskirts. */
const DEEP_EXTRACTOR_BLUEPRINT: EquipmentBlueprint = {
  id: 'deep-extractor',
  name: 'Deep extractor',
  technology: 'deep-extraction',
  inputs: [stack('frame', 4), stack('gearbox', 2), stack('circuit-board', 2)],
};
/** Plates alone make one, so outposts can build them without parts from another region. */
const DEPOT_STORAGE_BLUEPRINT: EquipmentBlueprint = {
  id: 'depot-storage',
  name: 'Depot storage',
  technology: 'depot-storage',
  inputs: [stack('frame', 4), stack('mechanical-part', 2)],
};
const CANNING_STATION_BLUEPRINT: EquipmentBlueprint = {
  id: 'canning-station',
  name: 'Canning station',
  technology: 'canning',
  inputs: [stack('plate', 6), stack('mechanical-part', 2), stack('electrical-part', 2)],
};
/**
 * Canisters are used again and again, so each costs about as much material as a greenhouse. The
 * price needs only scrap, because canisters supply the first outposts.
 */
const CANISTER_RECIPE: OpeningRecipe = {
  id: 'canister',
  name: 'Empty canister',
  technology: 'canning',
  inputs: [stack('plate', 12), stack('mechanical-part', 4)],
  outputs: [stack('canister', 1)],
  seconds: 12,
  handcraft: true,
  minifab: true,
};
/** Its ceramic comes from silica, so the first one follows a restored wetland. */
const NURSERY_BLUEPRINT: EquipmentBlueprint = {
  id: 'nursery',
  name: 'Nursery',
  technology: 'horticulture',
  inputs: [
    stack('frame', 4),
    stack('mechanical-part', 2),
    stack('ceramic', 6),
    stack('circuit-board', 2),
  ],
};
const REGIONAL_BLUEPRINTS = [
  POWER_PYLON_BLUEPRINT,
  COAL_SMELTER_BLUEPRINT,
  ADVANCED_FABRICATOR_BLUEPRINT,
  SMELTER_BLUEPRINT,
  HEATED_GREENHOUSE_BLUEPRINT,
  GLASSHOUSE_BLUEPRINT,
  DEEP_EXTRACTOR_BLUEPRINT,
  DEPOT_STORAGE_BLUEPRINT,
  CANNING_STATION_BLUEPRINT,
  NURSERY_BLUEPRINT,
  SCRAP_BUGGY_BLUEPRINT,
];

const regionalNames: Readonly<Record<string, string>> = {
  'coal-power': 'Coal power',
  'pollution-mitigation': 'Pollution mitigation',
};
/** Tier 1 kit technologies cost more Basic kits; each kit carries 10 s of field work. */
const BASIC_KIT_COSTS: Readonly<Record<string, number>> = {
  'sorting-logistics': 10,
  'power-pylons': 10,
  storage: 15,
  'water-treatment': 20,
  canning: 15,
  greenhouse: 30,
  'coal-power': 20,
  'pollution-mitigation': 25,
  'ore-smelting': 15,
  'advanced-fabrication': 20,
};

const kitTechnology = (id: string, name: string, requires: readonly string[]) => ({
  id,
  name,
  requires,
  costs: [stack('research-kit', BASIC_KIT_COSTS[id])],
  seconds: BASIC_KIT_COSTS[id] * 10,
});

/** Tier 2: each cycle pays one Basic and one Survey kit, with 30 s of field work. */
const surveyTechnology = (
  id: string,
  name: string,
  requires: readonly string[],
  cycles: number,
): OpeningTechnology => ({
  id,
  name,
  requires,
  costs: [stack('research-kit', cycles), stack('survey-kit', cycles)],
  seconds: cycles * 30,
});

const ELECTRIC_SMELTING = surveyTechnology(
  'electric-smelting',
  'Electric smelting',
  ['ore-smelting', 'advanced-fabrication'],
  20,
);
const HEATED_GREENHOUSE = surveyTechnology(
  'heated-greenhouse',
  'Heated greenhouses',
  ['greenhouse', 'ore-smelting', 'advanced-fabrication'],
  20,
);
const DEEP_EXTRACTION = surveyTechnology(
  'deep-extraction',
  'Deep extraction',
  ['ore-smelting', 'advanced-fabrication'],
  20,
);
const DEPOT_STORAGE = surveyTechnology(
  'depot-storage',
  'Depot storage',
  ['sorting-logistics', 'ore-smelting', 'advanced-fabrication'],
  10,
);
const CERAMICS = surveyTechnology(
  'ceramics',
  'Ceramics',
  ['ore-smelting', 'advanced-fabrication'],
  20,
);
/** The upgrade that lets restoration feed the factory: seedlings, and the kits made from them. */
const HORTICULTURE = surveyTechnology(
  'horticulture',
  'Horticulture',
  ['greenhouse', 'ceramics'],
  30,
);

/** Tier 3: each cycle pays one Basic, one Survey and one Ecology kit, with 60 s of field work. */
const ecologyTechnology = (
  id: string,
  name: string,
  requires: readonly string[],
  cycles: number,
): OpeningTechnology => ({
  id,
  name,
  requires,
  costs: [stack('research-kit', cycles), stack('survey-kit', cycles), stack('ecology-kit', cycles)],
  seconds: cycles * 60,
});

const GLASSHOUSE = ecologyTechnology(
  'glasshouse',
  'Glasshouses',
  ['heated-greenhouse', 'horticulture'],
  40,
);
const regionalTechnologies = revisedTechnologies.flatMap((technology): OpeningTechnology[] => {
  const name = regionalNames[technology.id] ?? technology.name;
  const balanced = BASIC_KIT_COSTS[technology.id]
    ? kitTechnology(technology.id, name, technology.requires)
    : { ...technology, name };
  if (technology.id === 'coal-power')
    return [balanced, kitTechnology('ore-smelting', 'Ore smelting', ['coal-power', 'extraction'])];
  // Basic kits only, so that canisters are ready for the first outpost.
  if (technology.id === 'water-treatment')
    return [balanced, kitTechnology('canning', 'Canisters', ['water-treatment'])];
  if (technology.id === 'greenhouse')
    return [balanced, HEATED_GREENHOUSE, HORTICULTURE, GLASSHOUSE];
  // The first vehicle comes early: the larger regional maps are slow to cross on foot.
  if (technology.id === 'basic-fabrication') return [balanced, SCRAP_BUGGY_TECHNOLOGY];
  if (technology.id === 'laboratory-research')
    return [
      balanced,
      kitTechnology('advanced-fabrication', 'Advanced fabrication', [
        'medium-fabrication',
        'laboratory-research',
      ]),
      ELECTRIC_SMELTING,
      DEEP_EXTRACTION,
      DEPOT_STORAGE,
      CERAMICS,
      // Early enough to reach the first distant lake, which Water treatment needs power for.
      kitTechnology('power-pylons', 'Power pylons', [
        'electrical-engineering',
        'laboratory-research',
      ]),
    ];
  return [balanced];
});
const regionalBlueprints = [...revisedBlueprints, ...REGIONAL_BLUEPRINTS];

const smelt = (
  machine: 'coal-smelter' | 'smelter',
  id: string,
  name: string,
  inputs: readonly ItemStack[],
  outputs: readonly ItemStack[],
): OpeningRecipe => ({
  id,
  name,
  technology: machine === 'smelter' ? 'electric-smelting' : 'ore-smelting',
  inputs,
  outputs,
  seconds: 2,
  handcraft: false,
  minifab: false,
  machine,
});

const part = (
  id: string,
  name: string,
  inputs: readonly ItemStack[],
  output: ItemStack,
  seconds: number,
  personal = true,
): OpeningRecipe => ({
  id,
  name,
  technology: 'advanced-fabrication',
  inputs,
  outputs: [output],
  seconds,
  handcraft: personal,
  minifab: personal,
});

const regionalRecipes: readonly OpeningRecipe[] = [
  ...revisedRecipes,
  ...REGIONAL_BLUEPRINTS.map(equipmentRecipe),
  CANISTER_RECIPE,
  // Coal-fired: twice the output of an electric smelter, paid for with a coal of fuel per batch
  // on top of steel's carbon, and every coal pollutes.
  smelt(
    'coal-smelter',
    'fire-iron-plate',
    'Steel plate (coal-fired)',
    [stack('iron-ore', 4), stack('coal', 4)],
    [stack('plate', 4)],
  ),
  smelt(
    'coal-smelter',
    'fire-copper-coil',
    'Copper coil (coal-fired)',
    [stack('copper-ore', 4), stack('coal', 2)],
    [stack('copper-coil', 2)],
  ),
  // Electric: steel still needs carbon, so its coal is an ingredient; copper needs no coal.
  smelt(
    'smelter',
    'smelt-iron-plate',
    'Steel plate',
    [stack('iron-ore', 2), stack('coal', 1)],
    [stack('plate', 2)],
  ),
  smelt(
    'smelter',
    'smelt-copper-coil',
    'Copper coil',
    [stack('copper-ore', 2)],
    [stack('copper-coil', 1)],
  ),
  // Fired like copper: silica needs no carbon, so coal here is only the smelter's fuel.
  {
    ...smelt(
      'coal-smelter',
      'fire-ceramic',
      'Ceramic (coal-fired)',
      [stack('silica', 4), stack('coal', 2)],
      [stack('ceramic', 2)],
    ),
    technology: CERAMICS.id,
  },
  {
    ...smelt('smelter', 'smelt-ceramic', 'Ceramic', [stack('silica', 2)], [stack('ceramic', 1)]),
    technology: CERAMICS.id,
  },
  {
    ...smelt(
      'coal-smelter',
      'fire-glass',
      'Glass (coal-fired)',
      [stack('silica', 4), stack('coal', 2)],
      [stack('glass', 2)],
    ),
    technology: GLASSHOUSE.id,
  },
  {
    ...smelt('smelter', 'smelt-glass', 'Glass', [stack('silica', 2)], [stack('glass', 1)]),
    technology: GLASSHOUSE.id,
  },
  part('frame', 'Frame', [stack('plate', 3)], stack('frame', 1), 4),
  part(
    'gearbox',
    'Gearbox',
    [stack('frame', 1), stack('mechanical-part', 2)],
    stack('gearbox', 1),
    6,
  ),
  part(
    'circuit-board',
    'Circuit board',
    [stack('electrical-part', 2), stack('copper-coil', 1)],
    stack('circuit-board', 1),
    6,
  ),
  // Survey kits are factory work: only the Advanced Fabricator takes three distinct inputs.
  part(
    'survey-research-kit',
    'Survey research kit',
    [stack('gearbox', 1), stack('circuit-board', 1), stack('frame', 1)],
    stack('survey-kit', 1),
    12,
    false,
  ),
  {
    ...part('planter', 'Planter', [stack('ceramic', 2), stack('frame', 1)], stack('planter', 1), 6),
    technology: HORTICULTURE.id,
  },
  {
    id: 'seedling-tray',
    name: 'Seedling tray',
    technology: HORTICULTURE.id,
    inputs: [stack('planter', 1)],
    outputs: [stack('seedling-tray', 1)],
    seconds: 24,
    handcraft: false,
    minifab: false,
    machine: 'nursery',
    water: 10,
  },
  {
    ...part(
      'ecology-research-kit',
      'Ecology research kit',
      [stack('seedling-tray', 1), stack('circuit-board', 1), stack('gearbox', 1)],
      stack('ecology-kit', 1),
      12,
      false,
    ),
    technology: HORTICULTURE.id,
  },
];

const STARTING_REGIONAL_OPENING: OpeningCatalogue = {
  content: {
    version: 'regional-progression-1',
    items: {
      ...REVISED_OPENING.content.items,
      ...equipmentItems(REGIONAL_BLUEPRINTS),
      'copper-coil': { stackLimit: 100, solidValue: 4 },
      frame: { stackLimit: 50, solidValue: 6 },
      gearbox: { stackLimit: 50, solidValue: 14 },
      'circuit-board': { stackLimit: 50, solidValue: 12 },
      'survey-kit': { stackLimit: 50, solidValue: 32 },
      ceramic: { stackLimit: 100, solidValue: 2 },
      glass: { stackLimit: 100, solidValue: 2 },
      planter: { stackLimit: 50, solidValue: 10 },
      'seedling-tray': { stackLimit: 50, solidValue: 10 },
      'ecology-kit': { stackLimit: 50, solidValue: 36 },
      // One to a slot, so a load is limited by room rather than by how many were made.
      canister: { stackLimit: 1, solidValue: 40 },
      'water-canister': { stackLimit: 1, solidValue: 40 },
    },
    recipes: Object.fromEntries(regionalRecipes.map((recipe) => [recipe.id, recipe])),
    technologies: regionalTechnologies.map((technology) => technology.id),
  },
  recipes: regionalRecipes,
  technologies: regionalTechnologies,
  blueprints: regionalBlueprints,
  energy: REGIONAL_ENERGY_RULES,
};

/** New-game rules with the balancing tool's numbers in place of the starting ones. */
export function regionalOpening({
  recipes = {},
  technologies = {},
}: BalanceTuning): OpeningCatalogue {
  const start = STARTING_REGIONAL_OPENING;
  const tunedRecipes = start.recipes.map((recipe) => ({ ...recipe, ...recipes[recipe.id] }));
  // A building's price is its recipe's inputs, and sets what recovering it is worth.
  const blueprints = start.blueprints.map((blueprint) => ({
    ...blueprint,
    inputs: recipes[`assemble-${blueprint.id}`]?.inputs ?? blueprint.inputs,
  }));
  return {
    ...start,
    content: {
      ...start.content,
      items: { ...start.content.items, ...equipmentItems(blueprints) },
      recipes: Object.fromEntries(tunedRecipes.map((recipe) => [recipe.id, recipe])),
    },
    recipes: tunedRecipes,
    technologies: start.technologies.map((technology) => ({
      ...technology,
      ...technologies[technology.id],
    })),
    blueprints,
  };
}

export const REGIONAL_OPENING = regionalOpening(BALANCE_TUNING);

/** The catalogue every New Game starts with. Older saves keep the catalogue they were made with. */
export const NEW_GAME_OPENING = REGIONAL_OPENING;

/** Every catalogue whose saves still play. */
export const OPENING_CATALOGUES: readonly OpeningCatalogue[] = [
  LEGACY_OPENING,
  REVISED_OPENING,
  REGIONAL_OPENING,
];

export function openingCatalogue(version: unknown): OpeningCatalogue | undefined {
  return OPENING_CATALOGUES.find((catalogue) => catalogue.content.version === version);
}

/** The one thing a Nursery grows, so it starts without being given a recipe. */
export const nurseryRecipe = ({ recipes }: OpeningCatalogue): OpeningRecipe | undefined =>
  recipes.find(({ machine }) => machine === 'nursery');

export const personalWorkSeconds = (recipe: OpeningRecipe): number =>
  recipe.personalSeconds ?? recipe.seconds;

const { handSalvageSeconds, prybarSalvageSeconds } = balanceNumbers(BALANCE_TUNING);

export const OPENING_SETTINGS = Object.freeze({
  reach: 2,
  handSalvageSeconds,
  prybarSalvageSeconds,
  starterScrap: 250_000,
  groundMergeRadius: 0.75,
  baseChargeSeconds: 60,
  baseTurns: 5,
  maxDegreesPerSecond: 720,
});

/** Fraction of the current salvage cycle completed, or null when nothing is being salvaged. */
export function salvageProgress(
  opening:
    | {
        readonly tool: string | null;
        readonly state: { readonly salvage: { readonly remaining: number } | null };
      }
    | null
    | undefined,
): number | null {
  const job = opening?.state.salvage;
  if (!job) return null;
  const seconds =
    opening.tool === 'prybar'
      ? OPENING_SETTINGS.prybarSalvageSeconds
      : OPENING_SETTINGS.handSalvageSeconds;
  return Math.min(1, Math.max(0, 1 - job.remaining / seconds));
}

export const ITEM_NAMES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    [...EQUIPMENT_BLUEPRINTS, ...REGIONAL_BLUEPRINTS].map((b) => [b.id, b.name]),
  ),
  ...Object.fromEntries(RESOURCE_IDS.map((id) => [id, RESOURCES[id].name])),
  plate: 'Metal plate',
  wire: 'Recovered wire',
  'mechanical-part': 'Mechanical part',
  'electrical-part': 'Electrical part',
  prybar: 'Scrap prybar',
  minifab: 'Mini Fabricator',
  'research-kit': 'Basic research kit',
  'copper-coil': 'Copper coil',
  frame: 'Frame',
  gearbox: 'Gearbox',
  'circuit-board': 'Circuit board',
  'survey-kit': 'Survey research kit',
  ceramic: 'Ceramic',
  glass: 'Glass',
  planter: 'Planter',
  'seedling-tray': 'Seedling tray',
  'ecology-kit': 'Ecology research kit',
  canister: 'Empty canister',
  'water-canister': 'Water canister',
};

export const OPENING_SOURCE_IDS = {
  recipes: {
    ...Object.fromEntries(
      EQUIPMENT_BLUEPRINTS.map((b) => [`assemble-${b.id}`, `recipe.${b.id.replaceAll('-', '_')}`]),
    ),
    'scrap-prybar': 'recipe.prybar',
    'metal-plate': 'recipe.plate',
    'recovered-wire': 'recipe.wire',
    'mechanical-part': 'recipe.mechanical',
    'electrical-part': 'recipe.electrical',
    'base-minifab': 'recipe.minifab',
    'basic-research-kit': 'recipe.basic_research_kit',
  },
  technologies: {
    'improvised-tools': 'tech.improvised_tools',
    'material-recovery': 'tech.material_recovery',
    'mechanical-assembly': 'tech.mechanical_assembly',
    'electrical-assembly': 'tech.electrical_assembly',
    'mini-fabrication': 'tech.mini_fabrication',
    'electrical-engineering': 'future.electrical_engineering',
    'solar-power': 'future.solar',
    'wind-power': 'future.wind',
    'mixed-recycling': 'future.recycling',
    'basic-fabrication': 'future.basic_fabrication',
    'medium-fabrication': 'future.medium_fabrication',
    extraction: 'future.extraction',
    'laboratory-research': 'future.laboratory',
    'basic-logistics': 'tech.basic_logistics',
    'sorting-logistics': 'future.logistics',
    storage: 'tech.energy_storage',
    'water-treatment': 'tech.water_treatment',
    greenhouse: 'tech.greenhouse',
    'coal-power': 'future.coal',
    'pollution-mitigation': 'tech.pollution_mitigation',
  },
  items: {
    ...Object.fromEntries(
      EQUIPMENT_BLUEPRINTS.map((b) => [b.id, `item.${b.id.replaceAll('-', '_')}`]),
    ),
    scrap: 'item.scrap',
    coal: 'item.coal',
    plate: 'item.plate',
    wire: 'item.wire',
    'mechanical-part': 'item.mechanical',
    'electrical-part': 'item.electrical',
    prybar: 'item.prybar',
    minifab: 'item.minifab',
    'research-kit': 'item.basic_research_kit',
  },
} as const;

/** No implicit free recipes or technologies for unpriced future authoring records. */
export const DEFERRED_CONTENT = [
  'recipe.crank_gearing',
  'recipe.charge_storage',
  'future.minifab_coal',
] as const;

export const chargeCapacity = (level: number): number => 60 * 1.5 ** level;

export const upgradeCostMultiplier = (level: number): number => 2 ** (level - 1);

export const turnsToFull = (gearing: number): number => Math.max(1, 5 - gearing);

/** Validate topology/capabilities before any executor can spend stock. */
export function validateOpeningCatalogue(
  recipes = LEGACY_OPENING.recipes,
  technologies = LEGACY_OPENING.technologies,
  { content, blueprints } = LEGACY_OPENING,
): void {
  if (
    new Set(recipes.map((recipe) => recipe.id)).size !== recipes.length ||
    new Set(technologies.map((technology) => technology.id)).size !== technologies.length
  )
    throw new Error('Duplicate catalogue ID');
  for (const technology of technologies) {
    if (!Number.isFinite(technology.seconds) || technology.seconds <= 0 || !technology.costs.length)
      throw new Error('Unpriced technology');
    const costs = technology.costs;
    if (
      new Set(costs.map((cost) => cost.item)).size !== costs.length ||
      costs.some(
        (cost) =>
          !Object.hasOwn(content.items, cost.item) ||
          !Number.isSafeInteger(cost.quantity) ||
          cost.quantity <= 0,
      )
    )
      throw new Error('Invalid research costs');
  }
  const visited = new Set<string>(),
    visiting = new Set<string>();

  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error('Cyclic opening catalogue');
    if (visited.has(id)) return;
    const technology = technologies.find((entry) => entry.id === id);
    if (!technology) throw new Error('Unknown opening prerequisite');
    visiting.add(id);
    technology.requires.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  };

  technologies.forEach((technology) => visit(technology.id));
  const walked = new Set<string>();

  const walk = (recipe: OpeningRecipe, path: ReadonlySet<string>) => {
    if (path.has(recipe.id)) throw new Error('Cyclic opening recipe');
    if (walked.has(recipe.id)) return;
    const next = new Set(path).add(recipe.id);
    for (const input of recipe.inputs) {
      const precursor = recipes.find(
        (entry) => entry.minifab && entry.outputs.some((output) => output.item === input.item),
      );
      if (precursor) walk(precursor, next);
    }
    walked.add(recipe.id);
  };

  for (const recipe of recipes) {
    if (!Number.isFinite(personalWorkSeconds(recipe)) || personalWorkSeconds(recipe) <= 0)
      throw new Error('Invalid personal recipe duration');
    walk(recipe, new Set());
    visit(recipe.technology);

    const value = (items: readonly ItemStack[]) =>
      items.reduce((total, item) => {
        const definition = content.items[item.item];
        if (!definition) throw new Error('Unknown opening material');
        return total + definition.solidValue * item.quantity;
      }, 0);

    if (value(recipe.inputs) !== (recipe.id === 'base-minifab' ? 14 : value(recipe.outputs)))
      throw new Error('Opening recipe does not conserve material');
  }

  // Raw resources come from deposits, by salvage or extraction, rather than from recipes.
  const unlocked = new Set<string>(),
    materials = new Set<string>(RESOURCE_IDS.filter((id) => Object.hasOwn(content.items, id)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const technology of technologies)
      if (
        !unlocked.has(technology.id) &&
        technology.requires.every((id) => unlocked.has(id)) &&
        technology.costs.every((cost) => materials.has(cost.item))
      ) {
        unlocked.add(technology.id);
        changed = true;
      }
    for (const recipe of recipes)
      if (
        unlocked.has(recipe.technology) &&
        recipe.inputs.every((input) => materials.has(input.item))
      )
        for (const output of recipe.outputs)
          if (!materials.has(output.item)) {
            materials.add(output.item);
            changed = true;
          }
  }
  if (unlocked.size !== technologies.length)
    throw new Error('Unreachable research cost or prerequisite');
  for (const equipment of blueprints)
    if (
      !unlocked.has(equipment.technology) ||
      equipment.inputs.some((input) => !materials.has(input.item))
    )
      throw new Error('Unreachable equipment construction');
  const route = new Set(unlocked);
  for (const entry of RESEARCH_ROADMAP) {
    if (!entry.requires.every((id) => route.has(id))) throw new Error('Unreachable roadmap branch');
    route.add(entry.id);
  }
}
