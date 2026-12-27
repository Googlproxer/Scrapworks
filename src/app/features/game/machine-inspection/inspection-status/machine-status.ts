import { CANISTER, CANNING_SETTINGS, WATER_CANISTER } from '@content/canisters';
import { worksInJobs } from '@content/environment';
import { FACTORY_SETTINGS } from '@content/factory';
import type { OpeningRecipe } from '@content/opening';
import { isItemStorage, type PowerNetworkSummary } from '@contracts/factory';
import type { Inspection } from '@contracts/simulation';
import type { BuildingView } from '@contracts/world';
import type { WaterFlow } from '@contracts/environment';
import { isFlowing } from '../utility-inspection/water-flow';
import { MACHINE_STATUS } from '../../field-kit/machine-advice';

export type StatusTone = 'ok' | 'alert' | 'idle';

/** The inspector's one-line state: a badge label, a short reason and its tone. */
export interface MachineStatusLine {
  readonly label: string;
  readonly reason: string;
  readonly tone: StatusTone;
}

/** The wired network that holds a machine, named as the Factory tab names it. */
export interface MachineNetwork {
  readonly name: string;
  readonly network: PowerNetworkSummary;
}

export function machineNetwork(
  networks: readonly PowerNetworkSummary[] | undefined,
  id: string | undefined,
): MachineNetwork | null {
  if (!id || !networks) return null;
  const index = networks.findIndex((network) => network.members.includes(id));
  return index < 0 ? null : { name: `Network ${index + 1}`, network: networks[index] };
}

/** How many machines share a network. Pylons only carry its cables, so they are left out. */
export function machinesOnNetwork(
  { members }: PowerNetworkSummary,
  buildings: readonly BuildingView[] = [],
): number {
  const pylons = new Set(
    buildings.flatMap(({ id, buildingId }) => (buildingId === 'power-pylon' ? [id] : [])),
  );
  return members.filter((id) => !pylons.has(id)).length;
}

/** Buildings that only hold or carry water, so they do no work of their own to report. */
const CARRIES_WATER: ReadonlySet<string | undefined> = new Set([
  'pipe',
  'pipe-junction',
  'water-tank',
  'water-return',
]);

/** What an idle canning station is waiting for. */
function canningWait({ input }: NonNullable<Inspection['entity']['machine']>): string {
  const holds = (item: string) => input.slots.some((slot) => slot?.item === item);

  if (holds(CANISTER)) return `needs ${CANNING_SETTINGS.litres} L of clean water`;
  return holds(WATER_CANISTER) ? 'its tank is full' : 'no canisters';
}

/** What a nursery needs before it can start its next tray. */
function nurseryWait(
  { input }: NonNullable<Inspection['entity']['machine']>,
  name: (item: string) => string,
): string {
  return input.slots.some(Boolean) ? 'needs clean water' : `needs ${name('planter')}`;
}

/**
 * Reads the simulation's status into a badge and reason, such as "Output blocked · output full".
 * `name` resolves item names; `recipe` is the machine's configured recipe, when it has one, and
 * `flow` the water crossing its ports.
 */
export function machineStatusLine(
  entity: Inspection['entity'],
  network: MachineNetwork | null,
  recipe: OpeningRecipe | undefined,
  name: (item: string) => string,
  flow?: WaterFlow,
): MachineStatusLine {
  const machine = entity.machine;
  const kind = entity.building?.buildingId;
  if (!machine) return { label: '', reason: '', tone: 'idle' };
  if (isItemStorage(kind))
    return machine.enabled
      ? { label: 'Transfers enabled', reason: '', tone: 'ok' }
      : { label: 'Transfers paused', reason: 'bag transfers still work', tone: 'idle' };
  if (kind === 'power-pylon')
    return network
      ? { label: 'Connected', reason: '', tone: 'ok' }
      : { label: 'Not connected', reason: 'no power source on this line', tone: 'idle' };
  if (!machine.enabled || machine.status === 'disabled')
    return { label: MACHINE_STATUS.disabled, reason: 'switched off', tone: 'idle' };
  if (CARRIES_WATER.has(kind) && isFlowing(flow))
    return { label: 'Flowing', reason: '', tone: 'ok' };
  const label = MACHINE_STATUS[machine.status];
  switch (machine.status) {
    case 'no-power':
      return {
        label,
        reason: !network ? 'not wired to a power source' : `${network.name} is short of power`,
        tone: 'alert',
      };
    case 'blocked':
      return {
        label,
        reason: machine.utility && !worksInJobs(kind) ? 'water buffers full' : 'output full',
        tone: 'alert',
      };
    case 'depleted':
      return { label, reason: 'deposit empty', tone: 'alert' };
    case 'missing-input': {
      if (kind === 'canning-station') return { label, reason: 'needs clean water', tone: 'alert' };
      if (kind === 'nursery') return { label, reason: nurseryWait(machine, name), tone: 'alert' };
      const stock = new Map<string, number>();
      for (const slot of machine.input.slots)
        if (slot) stock.set(slot.item, (stock.get(slot.item) ?? 0) + slot.quantity);
      const needs =
        kind === 'recycler'
          ? [{ item: 'scrap', quantity: FACTORY_SETTINGS.recyclerInput }]
          : (recipe?.inputs ?? []);
      const missing = needs.find((input) => (stock.get(input.item) ?? 0) < input.quantity);
      return {
        label,
        reason: missing ? `needs ${name(missing.item)}` : 'needs materials',
        tone: 'alert',
      };
    }
    case 'working':
      return { label, reason: '', tone: 'ok' };
    default:
      if (kind === 'canning-station') return { label, reason: canningWait(machine), tone: 'idle' };
      if (kind === 'nursery') return { label, reason: nurseryWait(machine, name), tone: 'idle' };
      return {
        label,
        reason:
          (kind === 'basic-fabricator' || kind === 'medium-fabricator') && !machine.recipe
            ? 'no recipe chosen'
            : '',
        tone: 'idle',
      };
  }
}
