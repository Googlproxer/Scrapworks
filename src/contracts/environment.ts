import type { MaterialPort } from './transport';

export type UtilityKind =
  | 'water-pump'
  | 'pipe'
  | 'pipe-junction'
  | 'water-treatment'
  | 'water-tank'
  | 'water-return'
  | 'canning-station'
  | 'nursery'
  | 'greenhouse'
  | 'heated-greenhouse'
  | 'glasshouse'
  | 'battery'
  | 'coal-generator'
  | 'air-scrubber';

export type CardinalDirection = 'north' | 'east' | 'south' | 'west';
export type WeatherKind = 'clear' | 'rain' | 'dunkelflaute';

/** Litres retain their extraction source and quality through every split and merge. */
export interface WaterBatch {
  source: string;
  volume: number;
  quality: number;
}

/** Litres a second that cross a building's water ports, averaged over the last second. */
export interface WaterFlow {
  readonly in: number;
  readonly out: number;
}

export interface WaterSource {
  id: string;
  cells: number[];
  volume: number;
  extracted: number;
  consumed: number;
  returned: number;
  refilled: number;
  transferredIn: number;
  transferredOut: number;
}

export interface UtilityData {
  water: WaterBatch[];
  /** Treated water waiting to leave, or the water set aside for the job a building is working on. */
  clean: WaterBatch[];
  source: string | null;
  overflow: CardinalDirection | null;
  charge: number;
  fuelEnergy: number;
  phase: 'off' | 'starting' | 'running' | 'stopping';
  transition: number;
  hold: number;
  positive: number;
  negative: number;
  generated: number;
}

export interface FluidConnection {
  id: string;
  from: string;
  output: MaterialPort;
  to: string;
  input: MaterialPort;
  bidirectional?: true;
}

export interface WeatherState {
  random: number;
  kind: WeatherKind;
  endTick: number;
  nextKind: Exclude<WeatherKind, 'clear'>;
  nextTick: number;
  nextDuration: number;
}

/** Land a greenhouse has worked. It keeps its plants after the greenhouse is gone. */
export interface Garden {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface EnvironmentResources {
  health: number[];
  landscapeHealth?: LandscapeHealthChunks;
  returnedWork?: Record<string, number>;
  detachedWork?: EnvironmentalWork[];
  epoch?: EnvironmentalEpoch;
  /** Land addresses hit by emissions since the last natural recovery interval. */
  suppressedLand?: Record<string, true>;
  nextRecovery?: number;
  /** Absent until the first greenhouse works, and in saves from before gardens. */
  gardens?: readonly Garden[];
  sources: WaterSource[];
  /** Water inside filled canisters, wherever they are. Absent until the first one is filled. */
  canned?: WaterBatch[];
  weather: WeatherState;
  connections: FluidConnection[];
  automaticConnections?: true;
  nextUpdate: number;
  completed: boolean;
  completedTick: number | null;
}

export interface EnvironmentalWork {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly kind: string;
  readonly positive: number;
  readonly negative: number;
}

export interface EnvironmentalEpoch {
  readonly recovery?: true;
  readonly work: EnvironmentalWork[];
  readonly returns: Record<string, number>;
  visits: number;
}

/** A chunk key owns 16 x 16 environmental samples. Absent values represent zero health. */
export type LandscapeHealthChunks = Record<string, Record<string, number>>;

export interface LandscapeHealthUpdate {
  readonly full: boolean;
  readonly chunks: Readonly<Record<string, Readonly<Record<string, number>> | null>>;
  readonly landArea: number;
  readonly waterArea: number;
  readonly restoredArea: number;
}

export type LandHabitat = 'valley' | 'shoreline' | 'highland';

export type LocalEcology =
  | { readonly habitat: 'water'; readonly source: string; readonly quality: number }
  | { readonly habitat: 'shoreline'; readonly status: 'unmeasured' }
  | {
      readonly habitat: LandHabitat;
      readonly health: number;
      readonly status: 'waiting' | 'recovering' | 'polluted' | 'ceiling' | 'industrial' | 'seeding';
      readonly pointsPerMinute: number;
    };

export interface EnvironmentSummary {
  readonly localEcology?: LocalEcology;
  readonly columns: number;
  readonly health: readonly number[];
  readonly landscapeHealth?: LandscapeHealthUpdate;
  readonly sources: readonly (Readonly<WaterSource> & {
    readonly quality?: number;
    readonly area?: number;
  })[];
  readonly connections: readonly Readonly<FluidConnection>[];
  readonly junctionOverflows?: Readonly<Partial<Record<string, CardinalDirection>>>;
  readonly gardens?: readonly Garden[];
  readonly weather: Readonly<WeatherState>;
  readonly average: number;
  readonly restored: number;
  readonly completed: boolean;
  readonly storedEnergy: number;
  readonly storageCapacity: number;
  readonly renewableAvailable: number;
  readonly renewableUsed: number;
  readonly coalUsed: number;
  readonly batteryRate: number;
  readonly forecastRenewable: number;
  readonly pollutionRate: number;
  readonly restorationRate: number;
}

export type EnvironmentTotals = Omit<
  EnvironmentSummary,
  'connections' | 'junctionOverflows' | 'gardens'
>;

export interface FluidCommand {
  type: 'fluid-overflow';
  target: string;
  direction: CardinalDirection | null;
}
