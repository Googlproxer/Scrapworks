/**
 * The events Scrapworks sends. A native version should keep these names and properties, so this file
 * stays free of Angular, PostHog and the DOM. See docs/design/player-analytics.md before adding one.
 */
export interface AnalyticsEvents {
  readonly game_started: { readonly start: GameStart };
  readonly research_completed: { readonly technology: string };
  readonly game_failed: { readonly stage: FailureStage };
  readonly save_failed: { readonly operation: string; readonly reason: string };
}

export type GameStart = 'new' | 'continue' | 'load';
export type FailureStage = 'simulation' | 'renderer' | 'scene';
export type AnalyticsProperties = Readonly<Record<string, string | number | boolean | null>>;

/** What is known about the open game when an event happens. */
export interface AnalyticsContext {
  readonly playthrough_id: string | null;
  readonly active_minutes: number | null;
  readonly map: string | null;
  readonly content_version: string | null;
}
