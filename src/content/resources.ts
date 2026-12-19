import { isResourceId, RESOURCE_IDS, type ResourceId } from '@contracts/world';

export { isResourceId, RESOURCE_IDS, type ResourceId };

/**
 * Names and balance for the raw resources that authored deposits can hold. The world contract owns
 * the list of IDs. Balance values are provisional playtest numbers.
 */
export interface ResourceDefinition {
  readonly name: string;
  /** Scrap-equivalent value, used by the material-conservation rules. */
  readonly solidValue: number;
  readonly stackLimit: number;
  /** The kind of region the resource is authored in. Descriptive only. */
  readonly region: string;
  /**
   * Average land health, as a percentage, that opens the deposit. A deposit of a gated resource
   * cannot be salvaged or extracted until the land within `RESOURCE_GATE_RADIUS` reaches this.
   * Omitted when the deposit is open from the start.
   */
  readonly opensAtHealth?: number;
}

export const RESOURCES = {
  scrap: { name: 'Mixed scrap', solidValue: 1, stackLimit: 100, region: 'Everywhere' },
  coal: { name: 'Coal', solidValue: 0, stackLimit: 100, region: 'Coal basin' },
  'iron-ore': { name: 'Iron ore', solidValue: 2, stackLimit: 100, region: 'Rocky outskirts' },
  'copper-ore': { name: 'Copper ore', solidValue: 2, stackLimit: 100, region: 'Rocky outskirts' },
  'wetland-silt': {
    name: 'Wetland silt',
    solidValue: 1,
    stackLimit: 100,
    region: 'Dead wetland',
    opensAtHealth: 50,
  },
  'lithium-salt': {
    name: 'Lithium salt',
    solidValue: 2,
    stackLimit: 100,
    region: 'Dry salt flat',
    opensAtHealth: 30,
  },
  'rare-crystal': {
    name: 'Rare crystal',
    solidValue: 3,
    stackLimit: 50,
    region: 'Remote highlands',
  },
} as const satisfies Readonly<Record<ResourceId, ResourceDefinition>>;

/** Metres from a deposit's centre over which land health is averaged to open it. */
export const RESOURCE_GATE_RADIUS = 8;

export function resourceDefinition(id: ResourceId): ResourceDefinition {
  return RESOURCES[id];
}

/** Health a gated resource needs before its deposits open, or null when it is open from the start. */
export function resourceGate(id: ResourceId): number | null {
  return resourceDefinition(id).opensAtHealth ?? null;
}

/** A deposit stays sealed until restoration opens it; opening is recorded once and kept. */
export function depositSealed(deposit: { readonly kind: ResourceId; readonly opened?: boolean }) {
  return resourceGate(deposit.kind) !== null && !deposit.opened;
}
