import type { EquipmentId, ExtractorKind, MachineKind } from '../contracts/factory';
import type { OpeningRecipe } from './opening';
import { BALANCE_TUNING } from '@content/balance-tuning';
import {
  balanceNumbers,
  STARTING_OUTCOMES,
  type BalanceNumbers,
  type BalanceTuning,
} from './balance';
import { EQUIPMENT_BLUEPRINTS, type EquipmentBlueprint } from './first-factory';
import { isTransportKind } from './transport';
import { isVehicleModel } from '../contracts/vehicle';
import { UTILITIES } from './environment';
import type { UtilityKind } from '../contracts/environment';

/** Item slots of the utilities that take items. A canning station takes a whole buggy load. */
const UTILITY_SLOTS: Partial<Record<string, { inputSlots: number; outputSlots: number }>> = {
  'coal-generator': { inputSlots: 2, outputSlots: 0 },
  'canning-station': { inputSlots: 8, outputSlots: 8 },
  nursery: { inputSlots: 4, outputSlots: 4 },
};

const utilityMachines = Object.fromEntries(
  Object.entries(UTILITIES).map(([id, { watts }]) => [
    id,
    { watts, ...(UTILITY_SLOTS[id] ?? { inputSlots: 0, outputSlots: 0 }) },
  ]),
) as Record<UtilityKind, { watts: number; inputSlots: number; outputSlots: number }>;

const {
  extractionSeconds,
  scrapExtractionSeconds,
  extractionQuantity,
  deepExtractionSpeed,
  recyclerSeconds,
  recyclerInput,
} = balanceNumbers(BALANCE_TUNING);

/** Provisional playtest values, using metres, watts, joules and simulation seconds. */
export const FACTORY_SETTINGS = Object.freeze({
  cableReach: 12,
  /** Between two pylons, which carry the cable from mast to mast. */
  pylonReach: 40,
  daySeconds: 240,
  initialDaySeconds: 60,
  solarWatts: 600,
  windFloorWatts: 250,
  windVariableWatts: 250,
  recyclerSeconds,
  recyclerInput,
  recyclerWindow: 3,
  extractionSeconds,
  scrapExtractionSeconds,
  extractionQuantity,
  deepExtractionSpeed,
});

/** Seconds for each batch. Scrap paces the first factory, so it has its own speed. */
export const extractionTime = (
  kind: ExtractorKind,
  item: string,
  numbers: ExtractionTimes = FACTORY_SETTINGS,
): number =>
  (item === 'scrap' ? numbers.scrapExtractionSeconds : numbers.extractionSeconds) /
  (kind === 'deep-extractor' ? numbers.deepExtractionSpeed : 1);

type ExtractionTimes = Pick<
  BalanceNumbers,
  'extractionSeconds' | 'scrapExtractionSeconds' | 'deepExtractionSpeed'
>;

type MachineRules = Readonly<
  Record<
    MachineKind,
    {
      readonly watts: number;
      readonly inputSlots: number;
      readonly outputSlots: number;
    }
  >
>;

export const STARTING_MACHINES: MachineRules = Object.freeze({
  ...utilityMachines,
  'power-pylon': { watts: 0, inputSlots: 0, outputSlots: 0 },
  'solar-panel': { watts: 0, inputSlots: 0, outputSlots: 0 },
  'wind-turbine': { watts: 0, inputSlots: 0, outputSlots: 0 },
  recycler: { watts: 120, inputSlots: 2, outputSlots: 6 },
  'basic-fabricator': { watts: 80, inputSlots: 4, outputSlots: 4 },
  'medium-fabricator': { watts: 100, inputSlots: 4, outputSlots: 4 },
  'advanced-fabricator': { watts: 150, inputSlots: 6, outputSlots: 4 },
  // The coal-fired Smelter draws only blower power; its heat comes from the coal it burns.
  'coal-smelter': { watts: 60, inputSlots: 4, outputSlots: 4 },
  smelter: { watts: 1500, inputSlots: 4, outputSlots: 4 },
  extractor: { watts: 120, inputSlots: 0, outputSlots: 4 },
  'deep-extractor': { watts: 300, inputSlots: 0, outputSlots: 4 },
  laboratory: { watts: 100, inputSlots: 4, outputSlots: 0 },
  'item-storage': { watts: 0, inputSlots: 8, outputSlots: 0 },
  'depot-storage': { watts: 0, inputSlots: 24, outputSlots: 0 },
});

/** Every machine, with its power draw as tuned. */
export const machineRules = ({ watts = {} }: BalanceTuning): MachineRules =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(STARTING_MACHINES).map(([kind, machine]) => [
        kind,
        { ...machine, watts: watts[kind as MachineKind] ?? machine.watts },
      ]),
    ) as MachineRules,
  );

export const MACHINES = machineRules(BALANCE_TUNING);

export const isMachineKind = (id: unknown): id is MachineKind =>
  typeof id === 'string' && Object.hasOwn(MACHINES, id);

export const isPlaceable = (id: unknown): id is EquipmentId =>
  id === 'power-connection' || isMachineKind(id) || isTransportKind(id) || isVehicleModel(id);

const values: Readonly<Record<string, number>> = {
  plate: 2,
  wire: 1,
  'mechanical-part': 4,
  'electrical-part': 4,
  'copper-coil': 4,
  frame: 6,
  gearbox: 14,
  'circuit-board': 12,
  ceramic: 2,
  glass: 2,
};

const pieceYield = (id: string): number => (id === 'conveyor' || id === 'pipe' ? 2 : 1);

const stackLimit = (id: string): number =>
  pieceYield(id) === 2 ? 40 : id === 'power-connection' || id === 'power-pylon' ? 20 : 5;

const ASSEMBLY_SECONDS: Readonly<Record<string, number>> = {
  'power-connection': 3,
  conveyor: 4,
  pipe: 4,
  'power-pylon': 6,
};

export function equipmentItems(blueprints: readonly EquipmentBlueprint[]) {
  return Object.fromEntries(
    blueprints.map((b) => [
      b.id,
      {
        stackLimit: stackLimit(b.id),
        solidValue:
          b.inputs.reduce((sum, s) => sum + values[s.item] * s.quantity, 0) / pieceYield(b.id),
      },
    ]),
  );
}

export const EQUIPMENT_ITEMS = equipmentItems(EQUIPMENT_BLUEPRINTS);

export const equipmentRecipe = (b: EquipmentBlueprint): OpeningRecipe => ({
  id: `assemble-${b.id}`,
  name: b.name,
  technology: b.technology,
  inputs: b.inputs,
  outputs: [{ item: b.id, quantity: pieceYield(b.id) }],
  seconds: ASSEMBLY_SECONDS[b.id] ?? 12,
  handcraft: true,
  minifab: true,
});

export const EQUIPMENT_RECIPES: readonly OpeningRecipe[] =
  EQUIPMENT_BLUEPRINTS.map(equipmentRecipe);

export const RECYCLER_OUTCOMES = BALANCE_TUNING.recyclerOutcomes ?? STARTING_OUTCOMES;

/** Simulation seconds since the reference sunrise, including the configured opening offset. */
function cycleSeconds(tick: number): number {
  return tick * 0.05 + FACTORY_SETTINGS.initialDaySeconds;
}

export function renewableFactors(tick: number): { daylight: number; wind: number } {
  const seconds = cycleSeconds(tick);
  return {
    daylight: Math.max(0, Math.sin((2 * Math.PI * seconds) / FACTORY_SETTINGS.daySeconds)),
    wind: 0.5 + 0.5 * Math.sin(seconds / 19) * Math.sin(seconds / 31),
  };
}

/** The hour at which solar output rises from zero; it falls back to zero twelve hours later. */
export const SUNRISE_HOUR = 6;

export interface DayClock {
  /** Whole in-game day, counted from 1. */
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  /** True while solar panels can generate, from sunrise until sunset. */
  readonly daytime: boolean;
}

/**
 * Maps the renewable day cycle onto a 24-hour clock. Solar output follows the sine in
 * `renewableFactors`, so it is zero from 18:00 to 06:00 and peaks at 12:00.
 */
export function dayClock(tick: number): DayClock {
  const fraction = cycleSeconds(tick) / FACTORY_SETTINGS.daySeconds;
  const minutes = Math.floor((fraction * 24 + SUNRISE_HOUR) * 60);
  const minuteOfDay = ((minutes % 1440) + 1440) % 1440;
  return {
    day: Math.floor(minutes / 1440) + 1,
    hour: Math.floor(minuteOfDay / 60),
    minute: minuteOfDay % 60,
    daytime: minuteOfDay >= SUNRISE_HOUR * 60 && minuteOfDay < (SUNRISE_HOUR + 12) * 60,
  };
}
