import { CANNING_JOBS } from '@content/canisters';
import { extractionTime, FACTORY_SETTINGS, MACHINES } from '@content/factory';
import { nurseryRecipe, REGIONAL_OPENING, REVISED_OPENING } from '@content/opening';
import type { EnvironmentSummary, WaterFlow } from '@contracts/environment';
import type { FactorySummary, MachineKind } from '@contracts/factory';
import { isExtractor, isItemStorage, POWER_TERMINAL_ID } from '@contracts/factory';
import type { DeconstructionFeedback, PlacementFeedback } from '@contracts/game-client';
import type { DeconstructionWarning } from '../game/deconstruction-ui-controller';
import type { OpeningView } from '@contracts/opening';
import type { Inspection } from '@contracts/simulation';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import { emptyTransport } from '@content/transport';
import { emptyToolbar } from '@contracts/toolbar';
import type { BuildingView, WorldView } from '@contracts/world';
import { emptyInventory } from '@simulation/domain/inventory';
import { newMachine } from '@simulation/factory';
import { newOpening } from '@simulation/opening';

const playerFixtures = [
  { id: 'opening', label: 'Opening' },
  { id: 'workshop', label: 'Workshop' },
  { id: 'deconstruct', label: 'Deconstruct warning' },
] as const;
const inspectionFixtures = [
  { id: 'recycler-working', label: 'Recycler working' },
  { id: 'recycler-blocked', label: 'Recycler blocked' },
  { id: 'recycler-distant', label: 'Recycler out of reach' },
  { id: 'extractor', label: 'Extractor working' },
  { id: 'fabricator', label: 'Fabricator working' },
  { id: 'laboratory', label: 'Laboratory working' },
  { id: 'generator', label: 'Coal generator' },
  { id: 'storage', label: 'Item storage' },
  { id: 'depot-storage', label: 'Depot storage' },
  { id: 'deep-extractor', label: 'Deep extractor' },
  { id: 'canning-station', label: 'Canning station' },
  { id: 'nursery', label: 'Nursery' },
  { id: 'pipe-junction', label: 'Pipe junction' },
  { id: 'water-flowing', label: 'Water treatment, full and flowing' },
  { id: 'water-stopped', label: 'Water treatment, full and stopped' },
  { id: 'water-tank', label: 'Water tank' },
  { id: 'sorter', label: 'Sorter' },
  { id: 'sorter-distant', label: 'Sorter out of reach' },
] as const;

export const PREVIEW_SURFACES = [
  { id: 'hud', label: 'Gameplay HUD', fixtures: playerFixtures },
  { id: 'field-kit', label: 'Field Kit', fixtures: playerFixtures },
  { id: 'inspection', label: 'Inspection', fixtures: inspectionFixtures },
] as const;

export type PreviewSurface = (typeof PREVIEW_SURFACES)[number];
export type PreviewFixtureId = PreviewSurface['fixtures'][number]['id'];

export interface PreviewFixture {
  readonly world: WorldView;
  readonly inspection?: Inspection;
  /** The inspected building is visible but too far away to change. */
  readonly outOfReach?: boolean;
  readonly selectionLabel?: string;
  readonly placementLabel?: string;
  readonly placementFeedback?: PlacementFeedback;
  readonly deconstructionFeedback?: DeconstructionFeedback;
  readonly deconstructionWarning?: DeconstructionWarning;
}

const scrap = { item: 'scrap', quantity: FACTORY_SETTINGS.recyclerInput };
const plate = { item: 'plate', quantity: 2 };
const wire = { item: 'wire', quantity: 3 };

function building(
  kind: MachineKind | 'conveyor' | 'sorter',
  column: number,
  row = 4,
): BuildingView {
  return {
    id: kind,
    buildingId: kind,
    position: { x: column + 0.5, y: 0, z: row + 0.5 },
    cell: { column, row },
    rotation: 0,
    footprint: { width: 1, depth: 1 },
  };
}

function factory(
  pipeConnected: boolean,
  recyclerBlocked: boolean,
  workshop = false,
): FactorySummary {
  const environment: EnvironmentSummary = {
    localEcology: { habitat: 'shoreline', health: 52, status: 'recovering', pointsPerMinute: 2 },
    columns: 3,
    health: [45, 56, 31, 58, 52, 49],
    sources: [
      {
        id: 'Basin lake',
        cells: [2],
        volume: 1480,
        extracted: 40,
        consumed: 5,
        returned: 20,
        refilled: 0,
        transferredIn: 0,
        transferredOut: 0,
        quality: 31,
      },
    ],
    connections: pipeConnected
      ? [
          {
            id: 'water-link',
            from: 'pipe-junction',
            output: 'right',
            to: 'water-tank',
            input: 'left',
            bidirectional: true,
          },
        ]
      : [],
    weather: {
      random: 1,
      kind: 'clear',
      endTick: 0,
      nextKind: 'rain',
      nextTick: 390,
      nextDuration: 180,
    },
    average: 48.5,
    restored: 0,
    completed: false,
    storedEnergy: 650,
    storageCapacity: 1200,
    renewableAvailable: 445,
    renewableUsed: 240,
    coalUsed: 0,
    batteryRate: 24,
    forecastRenewable: 310,
    pollutionRate: 0.2,
    restorationRate: 0.6,
  };
  return {
    daylight: 0.6,
    wind: 0.3,
    available: 445,
    requested: 240,
    used: 240,
    curtailed: 205,
    alerts: [
      ...(workshop
        ? [{ id: 'extractor', buildingId: 'extractor', status: 'depleted' } as const]
        : []),
      ...(recyclerBlocked
        ? [{ id: 'recycler', buildingId: 'recycler', status: 'blocked' } as const]
        : []),
    ],
    transport: {
      connections: [],
      segments: workshop
        ? [
            {
              id: 'conveyor',
              turn: 'straight',
              filters: [null, null],
              units: [{ item: 'wire', arrives: 0, lane: 0 }],
              status: 'incompatible',
            },
          ]
        : [],
      jams: workshop ? [{ id: 'conveyor', buildingId: 'conveyor' }] : [],
    },
    networks: [
      {
        id: 'battery',
        members: ['battery', 'recycler', 'solar-panel'],
        sources: { 'solar-panel': 1, battery: 1 },
        available: 445,
        requested: 240,
        used: 240,
        curtailed: 205,
        stored: 650,
        capacity: 1200,
      },
    ],
    connections: [
      {
        id: 'power-link',
        from: 'solar-panel',
        fromPort: POWER_TERMINAL_ID,
        to: 'recycler',
        toPort: POWER_TERMINAL_ID,
      },
    ],
    environment,
  };
}

function world(fixture: PreviewFixtureId): WorldView {
  const stocked = fixture !== 'opening';
  const state = newOpening();
  const bag = emptyInventory();
  const ledgers: Record<string, OpeningView['ledgers'][string]> = {};
  if (stocked) {
    const stocks = [
      { ...scrap, quantity: 28 },
      plate,
      wire,
      { item: 'solar-panel', quantity: 2 },
      { item: 'recycler', quantity: 1 },
      { item: 'item-storage', quantity: 3 },
      { item: 'pipe-junction', quantity: 1 },
    ];
    stocks.forEach((stack, index) => (bag.slots[index] = { ...stack }));
    const toolbar = emptyToolbar();
    toolbar.slots.splice(0, 5, 'solar-panel', 'recycler', 'item-storage', null, 'pipe-junction');
    state.toolbar = toolbar;
    state.researchQueue = ['mechanical-assembly', 'electrical-assembly'];
    state.moved = true;
    state.minifab = {
      ...state.minifab,
      owned: true,
      request: { recipe: 'metal-plate', left: 3 },
      job: { id: 'preview-minifab-cycle', recipe: 'metal-plate', remaining: 0.4 },
      input: [{ item: 'scrap', quantity: 2 }],
      output: [plate],
      outputRecipe: 'metal-plate',
      charge: 22,
      status: 'making',
    };
    for (const technology of REVISED_OPENING.technologies) {
      if (
        ['improvised-tools', 'material-recovery', 'mini-fabrication', 'mixed-recycling'].includes(
          technology.id,
        )
      ) {
        ledgers[technology.id] = { unlocked: true, work: technology.seconds, consumed: {} };
      }
    }
    ledgers['mechanical-assembly'] = { unlocked: false, work: 2.5, consumed: { plate: 2 } };
  }
  const inventory = Object.fromEntries(
    bag.slots.flatMap((stack) => (stack ? [[stack.item, stack.quantity]] : [])),
  );
  return {
    worldId: 'ui-preview-' + fixture,
    tick: stocked ? 180 : 0,
    stepSeconds: 1 / 20,
    nextEntityId: 1,
    player: { position: { x: 2.5, y: 0, z: 2.5 }, moving: false, sprinting: false, facing: 0 },
    inventory,
    opening: {
      // Only the current maps have these buildings.
      contentVersion: (fixture === 'depot-storage' ||
      fixture === 'deep-extractor' ||
      fixture === 'canning-station' ||
      fixture === 'nursery'
        ? REGIONAL_OPENING
        : REVISED_OPENING
      ).content.version,
      bag,
      state,
      tool: stocked ? 'prybar' : null,
      ledgers,
      extracted: stocked ? { scrap: 38 } : {},
    },
    equipment: stocked ? ['prybar'] : [],
    research: Object.keys(ledgers).filter((id) => ledgers[id].unlocked),
    productionTotals: stocked ? { plate: 14, wire: 11 } : {},
    deposits: [
      {
        id: 'nearby-scrap',
        kind: 'scrap',
        quantity: 140,
        position: { x: 3.5, y: 0, z: 3.5 },
        footprint: { width: 1, depth: 1 },
        rotation: 0,
      },
    ],
    buildings: stocked
      ? [
          building('solar-panel', 3),
          building('recycler', 4),
          ...(fixture === 'workshop'
            ? [building('conveyor', 2, 3), building('extractor', 14, 9)]
            : []),
        ]
      : [],
    factory: stocked
      ? factory(
          fixture === 'pipe-junction',
          fixture === 'workshop' || fixture === 'recycler-blocked',
          fixture === 'workshop',
        )
      : undefined,
  };
}

export function createPreviewFixture(fixture: PreviewFixtureId): PreviewFixture {
  if (fixture === 'recycler-distant')
    return { ...createPreviewFixture('recycler-working'), outOfReach: true };
  if (fixture === 'sorter-distant') return { ...createPreviewFixture('sorter'), outOfReach: true };
  const view = world(fixture);
  if (fixture === 'opening') return { world: view };
  if (fixture === 'deconstruct')
    return {
      world: view,
      deconstructionFeedback: { target: 'recycler', buildingId: 'recycler', reachable: true },
      deconstructionWarning: { target: 'recycler', buildingId: 'recycler' },
    };
  if (fixture === 'workshop') {
    return {
      world: view,
      selectionLabel: 'Cell 5, 5',
      placementLabel: 'This space is occupied.',
      placementFeedback: { valid: false, reason: 'occupied' },
    };
  }

  if (fixture === 'sorter') {
    const sorter = building('sorter', 6);
    return {
      world: { ...view, buildings: [...view.buildings, sorter] },
      inspection: {
        id: sorter.id,
        tick: view.tick,
        entity: {
          id: sorter.id,
          kind: 'building',
          building: sorter,
          transport: {
            ...emptyTransport(),
            filters: ['plate', 'wire', ANY_TRANSPORT_FILTER],
            units: [
              { item: 'plate', lane: 0, progress: 40 },
              { item: 'plate', lane: 0, progress: 10 },
              { item: 'scrap', lane: 2, progress: 60 },
            ],
            status: 'moving',
          },
        },
      },
    };
  }

  const kinds: Partial<Record<PreviewFixtureId, MachineKind>> = {
    'pipe-junction': 'pipe-junction',
    storage: 'item-storage',
    'depot-storage': 'depot-storage',
    extractor: 'extractor',
    'deep-extractor': 'deep-extractor',
    'canning-station': 'canning-station',
    nursery: 'nursery',
    fabricator: 'medium-fabricator',
    laboratory: 'laboratory',
    generator: 'coal-generator',
    'water-flowing': 'water-treatment',
    'water-stopped': 'water-treatment',
    'water-tank': 'water-tank',
  };
  const flows: Partial<Record<PreviewFixtureId, WaterFlow>> = {
    'pipe-junction': { in: 3.2, out: 3.2 },
    generator: { in: 1.6, out: 0 },
    'water-flowing': { in: 3.2, out: 3.2 },
    'water-stopped': { in: 0, out: 0 },
    'water-tank': { in: 4, out: 0.2 },
  };
  const kind = kinds[fixture] ?? 'recycler';
  const selected = building(kind, kind === 'recycler' ? 4 : 6);
  const machine = newMachine(kind, selected.id, null);
  if (kind === 'recycler') {
    const blocked = fixture === 'recycler-blocked';
    machine.input.slots[0] = { ...scrap };
    machine.output.slots[0] = { ...plate };
    if (blocked) {
      const limit = REVISED_OPENING.content.items['plate'].stackLimit;
      machine.output.slots = machine.output.slots.map(() => ({ item: 'plate', quantity: limit }));
    }
    machine.requested = MACHINES.recycler.watts;
    machine.allocated = MACHINES.recycler.watts;
    machine.status = blocked ? 'blocked' : 'working';
    machine.job = {
      recipe: 'recycle-scrap',
      remaining: blocked ? 0 : FACTORY_SETTINGS.recyclerSeconds * 0.55,
      inputs: [scrap],
      outputs: [plate, wire],
      outputCommitted: blocked,
    };
  } else if (isItemStorage(kind)) {
    machine.input.slots[0] = { ...wire };
    machine.input.slots[3] = { ...plate };
  } else if (isExtractor(kind) || kind === 'medium-fabricator' || kind === 'laboratory') {
    machine.requested = machine.allocated = MACHINES[kind].watts;
    machine.status = 'working';
    machine.enabled = true;
    if (isExtractor(kind)) {
      machine.deposit = view.deposits[0].id;
      machine.output.slots[0] = { item: 'scrap', quantity: 12 };
      machine.job = {
        recipe: 'extract-scrap',
        remaining: extractionTime(kind, 'scrap') * 0.4,
        inputs: [],
        outputs: [{ item: 'scrap', quantity: FACTORY_SETTINGS.extractionQuantity }],
        outputCommitted: false,
      };
    } else if (kind === 'laboratory') {
      machine.input.slots[0] = { item: 'plate', quantity: 5 };
    } else {
      const recipe = REVISED_OPENING.recipes.find(({ id }) => id === 'electrical-part')!;
      machine.recipe = recipe.id;
      machine.input.slots[0] = { ...plate };
      machine.input.slots[1] = { ...wire };
      machine.job = {
        recipe: recipe.id,
        remaining: recipe.seconds / 2,
        inputs: [...recipe.inputs],
        outputs: [...recipe.outputs],
        outputCommitted: false,
      };
    }
  } else if (kind === 'canning-station') {
    const [fill] = CANNING_JOBS;
    machine.requested = machine.allocated = MACHINES[kind].watts;
    machine.status = 'working';
    for (const slot of [0, 1, 2]) machine.input.slots[slot] = { ...fill.inputs[0] };
    for (const slot of [0, 1]) machine.output.slots[slot] = { ...fill.outputs[0] };
    machine.job = {
      recipe: fill.id,
      remaining: fill.seconds * 0.4,
      inputs: [...fill.inputs],
      outputs: [...fill.outputs],
      outputCommitted: false,
    };
    machine.utility!.water = [{ source: 'Basin lake', volume: 64, quality: 100 }];
    machine.utility!.clean = [{ source: 'Basin lake', volume: 100, quality: 100 }];
  } else if (kind === 'nursery') {
    const recipe = nurseryRecipe(REGIONAL_OPENING)!;
    machine.requested = machine.allocated = MACHINES[kind].watts;
    machine.status = 'working';
    machine.input.slots[0] = { item: 'planter', quantity: 6 };
    machine.output.slots[0] = { item: 'seedling-tray', quantity: 3 };
    machine.job = {
      recipe: recipe.id,
      remaining: recipe.seconds * 0.4,
      inputs: [...recipe.inputs],
      outputs: [...recipe.outputs],
      outputCommitted: false,
    };
    machine.utility!.water = [{ source: 'Basin lake', volume: 14, quality: 100 }];
    machine.utility!.clean = [{ source: 'Basin lake', volume: 10, quality: 100 }];
  } else if (kind === 'water-treatment') {
    const flowing = fixture === 'water-flowing';
    machine.status = flowing ? 'working' : 'blocked';
    if (flowing) machine.requested = machine.allocated = MACHINES[kind].watts;
    machine.utility!.clean = [{ source: 'Basin lake', volume: 24, quality: 100 }];
  } else if (kind === 'water-tank') {
    machine.utility!.water = [{ source: 'Basin lake', volume: 142, quality: 100 }];
  } else if (machine.utility) {
    machine.utility.overflow = 'west';
    machine.utility.water = [{ source: 'Basin lake', volume: 3, quality: 31 }];
  }

  const buildings = [...view.buildings.filter((entry) => entry.id !== selected.id), selected];
  if (kind === 'pipe-junction') buildings.push(building('water-tank', 7));
  return {
    world: {
      ...view,
      buildings,
      // Two recipes for the fabricator to choose between.
      research: [...view.research, 'electrical-assembly', 'laboratory-research'],
    },
    inspection: {
      id: selected.id,
      tick: view.tick,
      entity: { id: selected.id, kind: 'building', building: selected, machine },
      flow: flows[fixture],
    },
  };
}
