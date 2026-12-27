import type { CardinalDirection, UtilityKind } from '../contracts/environment';
import type { EquipmentBlueprint } from './first-factory';
import type { OpeningTechnology } from './opening';
import type { ConveyorTurn, MaterialPort, PortFacing } from '../contracts/transport';
import type { BuildingView, GridCell } from '../contracts/world';
import {
  conveyorExit,
  facingPorts,
  MATERIAL_PORTS,
  portDirection,
  snapPlacementTurn,
} from './transport';

export const FLUID_PORT_HEIGHT = 0.25;

export function fluidPortCardinal(
  building: Pick<BuildingView, 'rotation'>,
  port: MaterialPort,
): CardinalDirection {
  const { column, row } = portDirection(building, port);
  return column === 1 ? 'east' : column === -1 ? 'west' : row === 1 ? 'north' : 'south';
}

export function junctionPort(
  building: Pick<BuildingView, 'rotation'>,
  direction: CardinalDirection,
): PortFacing {
  return MATERIAL_PORTS.find((port) => fluidPortCardinal(building, port) === direction)!;
}

export function fluidPorts(
  kind: string,
  turn: ConveyorTurn = 'straight',
): {
  input: readonly MaterialPort[];
  output: readonly MaterialPort[];
} {
  if (kind === 'water-pump') return { input: [], output: ['back', 'left', 'right'] };
  if (kind === 'water-return') return { input: ['back', 'left', 'right'], output: [] };
  if (kind === 'water-treatment') return { input: ['back', 'left', 'right'], output: ['front'] };
  if (kind === 'nursery') return { input: ['back', 'left', 'right'], output: [] };
  if (isGreenhouse(kind) || kind === 'coal-generator') return { input: MATERIAL_PORTS, output: [] };
  if (kind === 'pipe') {
    const ports = ['back', conveyorExit(turn)] as const;
    return { input: ports, output: ports };
  }
  if (kind === 'pipe-junction' || kind === 'water-tank' || kind === 'canning-station')
    return { input: MATERIAL_PORTS, output: MATERIAL_PORTS };
  return { input: [], output: [] };
}

/** A pipe's aimed end stays fixed. A feeding terminal can guide its other end. */
export function pipePlacement(
  pipe: BuildingView,
  buildingAt: (cell: GridCell) => BuildingView | undefined,
) {
  return snapPlacementTurn(pipe.cell, pipe.rotation, (cell, _direction, rotation) => {
    const neighbour = buildingAt(cell);
    if (!neighbour) return false;
    const ports = fluidPorts(neighbour.buildingId, neighbour.pipeTurn);
    return ports.output.some((port) =>
      facingPorts({ ...pipe, rotation }, 'back', neighbour, port, FLUID_PORT_HEIGHT),
    );
  });
}

/** Provisional M8 balance: metres, seconds, litres, watts, joules and health percentage points. */
export const ENVIRONMENT_SETTINGS = Object.freeze({
  cadenceTicks: 20,
  recoveryTicks: 200,
  seedHealth: 80,
  passiveCeiling: 60,
  valleyRecovery: 1,
  rockyRecovery: 0.5,
  shorelineRecoveryMin: 0.5,
  shorelineRecoveryMax: 1.5,
  sourceLitresPerCell: 1000,
  refillPerCell: 0.01,
  rainRefillPerCell: 1,
  pumpRate: 6,
  pipeRate: 8,
  treatmentRate: 4,
  returnRate: 4,
  /** Horizontal metres to the centres of the land samples a scrubber can restore. */
  scrubberReach: 8,
  scrubberInfluence: 24,
  returnInfluence: 4,
  coalWatts: 12000,
  coalJoules: 500000,
  coalWaterPerJoule: 0.0002,
  coalPollutionPerJoule: 0.0006,
  coalStartSeconds: 12,
  coalStopSeconds: 8,
  coalHoldSeconds: 10,
  forecastSeconds: 60,
  forecastLeadTicks: 600,
  batteryJoules: 120000,
  batteryWatts: 1200,
  batteryEfficiency: 0.95,
});

/**
 * What each tier of greenhouse does with clean water and power. A better one covers more land in
 * about the same time, for less power and water per square metre.
 */
export const GREENHOUSES = Object.freeze({
  greenhouse: { reach: 16, influence: 70, water: 0.2 },
  'heated-greenhouse': { reach: 24, influence: 160, water: 0.4 },
  glasshouse: { reach: 36, influence: 360, water: 0.8 },
}) satisfies Partial<
  Readonly<
    Record<
      UtilityKind,
      {
        /** Horizontal metres to the centres of the land samples it can restore. */
        readonly reach: number;
        /** Health points a second. */
        readonly influence: number;
        /** Litres a second. */
        readonly water: number;
      }
    >
  >
>;

export type GreenhouseKind = keyof typeof GREENHOUSES;

export const isGreenhouse = (kind: unknown): kind is GreenhouseKind =>
  typeof kind === 'string' && Object.hasOwn(GREENHOUSES, kind);

/** Buildings that only take clean water, so untreated water stays in the pipe. */
export const needsCleanWater = (kind: unknown): boolean =>
  isGreenhouse(kind) || kind === 'canning-station' || kind === 'nursery';

/** Water buildings that work on one item at a time, like a fabricator, rather than all the time. */
export const worksInJobs = (kind: unknown): boolean =>
  kind === 'canning-station' || kind === 'nursery';

/** Coal and pollution balance owned by a content version, so a save keeps its own rules. */
export interface EnergyRules {
  readonly coalJoules: number;
  readonly coalPollutionPerJoule: number;
  /** Manhattan metres over which a polluting source spreads its emissions. */
  readonly pollutionRadius: number;
  /** Emissions from each coal a smelting recipe consumes, as carbon or fuel, spread over the job. */
  readonly smeltingPollutionPerCoal: number;
}

export const PROTOTYPE_ENERGY_RULES: EnergyRules = Object.freeze({
  coalJoules: ENVIRONMENT_SETTINGS.coalJoules,
  coalPollutionPerJoule: ENVIRONMENT_SETTINGS.coalPollutionPerJoule,
  pollutionRadius: 6,
  smeltingPollutionPerCoal: 0,
});

/**
 * Coal as the early and mid-game backbone (agreed 19 December 2026): one generator burns a coal
 * every 4 s at full output, and coal plants and steel smelting pollute strongly over a wide area.
 */
export const REGIONAL_ENERGY_RULES: EnergyRules = Object.freeze({
  coalJoules: 48_000,
  coalPollutionPerJoule: 0.012,
  pollutionRadius: 20,
  smeltingPollutionPerCoal: 288,
});

export const energyRules = (catalogue?: { readonly energy?: EnergyRules }): EnergyRules =>
  catalogue?.energy ?? PROTOTYPE_ENERGY_RULES;

export const UTILITIES: Readonly<Record<UtilityKind, { watts: number; litres: number }>> = {
  'water-pump': { watts: 60, litres: 12 },
  pipe: { watts: 0, litres: 6 },
  'pipe-junction': { watts: 0, litres: 12 },
  'water-treatment': { watts: 160, litres: 24 },
  'water-tank': { watts: 0, litres: 200 },
  'water-return': { watts: 0, litres: 12 },
  // Room for two canisters, so one can be poured in while the last is still draining away.
  'canning-station': { watts: 60, litres: 200 },
  // Two trays' worth, so the next can start while the pipe refills it.
  nursery: { watts: 150, litres: 24 },
  greenhouse: { watts: 180, litres: 12 },
  'heated-greenhouse': { watts: 360, litres: 24 },
  glasshouse: { watts: 720, litres: 48 },
  battery: { watts: 0, litres: 0 },
  'coal-generator': { watts: 0, litres: 24 },
  'air-scrubber': { watts: 120, litres: 0 },
};

export const isUtilityKind = (id: unknown): id is UtilityKind =>
  typeof id === 'string' && Object.hasOwn(UTILITIES, id);

export const isPipe = (id: unknown): boolean => id === 'pipe' || id === 'pipe-junction';

const part = (item: string, quantity: number) => ({ item, quantity });

export const ENVIRONMENT_BLUEPRINTS: readonly EquipmentBlueprint[] = [
  {
    id: 'water-pump',
    name: 'Water pump',
    technology: 'water-treatment',
    inputs: [part('plate', 4), part('mechanical-part', 2), part('electrical-part', 1)],
  },
  { id: 'pipe', name: 'Pipe', technology: 'water-treatment', inputs: [part('plate', 1)] },
  {
    id: 'pipe-junction',
    name: 'Pipe junction',
    technology: 'water-treatment',
    inputs: [part('plate', 2), part('mechanical-part', 1)],
  },
  {
    id: 'water-treatment',
    name: 'Water treatment',
    technology: 'water-treatment',
    inputs: [part('plate', 6), part('mechanical-part', 2), part('electrical-part', 2)],
  },
  {
    id: 'water-tank',
    name: 'Water tank',
    technology: 'water-treatment',
    inputs: [part('plate', 6)],
  },
  {
    id: 'water-return',
    name: 'Water return',
    technology: 'water-treatment',
    inputs: [part('plate', 2), part('mechanical-part', 1)],
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    technology: 'greenhouse',
    inputs: [part('plate', 8), part('mechanical-part', 3), part('electrical-part', 3)],
  },
  {
    id: 'battery',
    name: 'Grid battery',
    technology: 'storage',
    inputs: [part('plate', 4), part('wire', 4), part('electrical-part', 3)],
  },
  {
    id: 'coal-generator',
    name: 'Coal generator',
    technology: 'coal-power',
    inputs: [part('plate', 10), part('mechanical-part', 4), part('electrical-part', 3)],
  },
  {
    id: 'air-scrubber',
    name: 'Air scrubber',
    technology: 'pollution-mitigation',
    inputs: [part('plate', 6), part('mechanical-part', 2), part('electrical-part', 3)],
  },
];

const tech = (
  id: string,
  name: string,
  requires: string[],
  kits: number,
  seconds: number,
): OpeningTechnology => ({
  id,
  name,
  requires,
  costs: [part('research-kit', kits)],
  seconds,
});

export const ENVIRONMENT_TECHNOLOGIES: readonly OpeningTechnology[] = [
  tech('storage', 'Energy storage', ['electrical-engineering', 'laboratory-research'], 4, 50),
  tech('water-treatment', 'Water treatment', ['laboratory-research', 'mixed-recycling'], 6, 60),
  tech('greenhouse', 'Greenhouse restoration', ['water-treatment', 'storage'], 8, 80),
  tech(
    'coal-power',
    'Coal power — optional',
    ['electrical-engineering', 'laboratory-research'],
    4,
    50,
  ),
  tech(
    'pollution-mitigation',
    'Pollution mitigation — optional',
    ['coal-power', 'water-treatment'],
    6,
    60,
  ),
];
