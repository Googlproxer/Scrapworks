/**
 * The events Scrapworks sends. A native version should keep these names and properties, so this file
 * stays free of Angular, PostHog and the DOM. See docs/design/player-analytics.md before adding one.
 */
export interface AnalyticsEvents {
  readonly menu_opened: { readonly load_seconds: number };
  readonly game_started: { readonly start: GameStart };
  readonly world_ready: { readonly start: GameStart; readonly load_seconds: number };
  readonly milestone_reached: {
    readonly milestone: Milestone;
    /** Active minutes since the milestone before it, or null when that one was not seen. */
    readonly minutes_since_last: number | null;
  };
  readonly research_completed: { readonly technology: string; readonly source: ResearchSource };
  readonly play_checkpoint: {
    readonly guide_step: string;
    readonly last_milestone: Milestone | null;
    readonly minutes_since_milestone: number | null;
    readonly buildings: number;
    /** Average health of all land and water, from 0 to 100. */
    readonly land_health: number | null;
    readonly frames_per_second: number | null;
  };
  readonly game_failed: { readonly stage: FailureStage };
  readonly save_failed: { readonly operation: string; readonly reason: string };
}

export type GameStart = 'new' | 'continue' | 'load';
export type FailureStage = 'simulation' | 'renderer' | 'scene';
export type ResearchSource = 'field' | 'laboratory' | 'both' | 'unknown';

/**
 * Steps that show how far a player got, each sent once per playthrough. Adding a name here makes
 * `features/game/play-analytics/milestones.ts` ask for the rule that detects it.
 */
export type Milestone =
  | 'first_scrap'
  | 'prybar_made'
  | 'recovery_researched'
  | 'parts_researched'
  | 'minifab_made'
  | 'power_placed'
  | 'extractor_running'
  | 'recycler_running'
  | 'fabricator_placed'
  | 'research_kit_made'
  | 'lab_running'
  | 'water_researched'
  | 'greenhouse_researched'
  | 'greenhouse_placed'
  | 'greenhouse_running'
  | 'land_restored'
  | 'buggy_placed'
  | 'heated_greenhouse_researched'
  | 'heated_greenhouse_running'
  | 'depot_storage_placed'
  | 'deep_extractor_placed'
  | 'canister_made'
  | 'canister_filled'
  | 'ceramic_made'
  | 'nursery_placed'
  | 'seedling_tray_made'
  | 'ecology_kit_made'
  | 'glasshouse_researched'
  | 'glass_made'
  | 'glasshouse_running';

export type AnalyticsProperties = Readonly<Record<string, string | number | boolean | null>>;

/** What is known about the open game when an event happens. */
export interface AnalyticsContext {
  readonly playthrough_id: string | null;
  readonly active_minutes: number | null;
  readonly map: string | null;
  readonly content_version: string | null;
}

/** What an error report says as well, because it helps to repeat the fault. */
export interface AnalyticsFaultDetails {
  readonly last_milestone: Milestone | null;
  readonly buildings: number | null;
  readonly graphics_card: string | null;
}

export interface GameDescription {
  readonly context: AnalyticsContext;
  readonly faultDetails: AnalyticsFaultDetails;
}
