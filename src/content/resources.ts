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
  silica: {
    name: 'Silica',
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
  tourmaline: {
    name: 'Tourmaline',
    solidValue: 3,
    stackLimit: 50,
    region: 'Remote highlands',
  },
} as const satisfies Readonly<Record<ResourceId, ResourceDefinition>>;

/** Metres from a deposit's centre over which land health is averaged to open it. */
export const RESOURCE_GATE_RADIUS = 8;

/** The trickle an opened gated deposit still yields once the land around it is dead. */
export const MIN_DEPOSIT_FLOW = 0.1;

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

/**
 * Extraction rate, from the minimum trickle to 1, for an opened deposit given the land health
 * around it. An opened deposit stays open, but its flow falls in step with the land below the
 * resource's opening threshold. Resources without a gate always flow at the full rate.
 */
export function depositFlow(id: ResourceId, health: number): number {
  const gate = resourceGate(id);
  if (gate === null) return 1;
  return Math.min(1, Math.max(MIN_DEPOSIT_FLOW, health / gate));
}
