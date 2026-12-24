import { InjectionToken } from '@angular/core';
import { environment } from '@environments/environment';
import type { Environment } from '@environments/environment.api';
import type { AnalyticsProperties } from './analytics-events';

export type AnalyticsSettings = NonNullable<Environment['analytics']>;

/** The part of an analytics platform the game relies on. */
export interface AnalyticsClient {
  capture(event: string, properties: AnalyticsProperties): void;
  captureError(error: unknown, properties: AnalyticsProperties): void;
  /** Stops sending and removes everything the platform stored in this browser. */
  stop(): void;
  /** Starts sending again after `stop`, as a new anonymous player. */
  resume(): void;
}

export type AnalyticsClientLoader = (settings: AnalyticsSettings) => Promise<AnalyticsClient>;

export type AnalyticsReportSender = (
  settings: AnalyticsSettings,
  error: unknown,
  properties: AnalyticsProperties,
) => Promise<void>;

/** Null wherever nothing may be sent, which includes every development build. */
export const ANALYTICS_SETTINGS = new InjectionToken<AnalyticsSettings | null>(
  'Analytics settings',
  { factory: () => (environment.dev ? null : (environment.analytics ?? null)) },
);

/** PostHog is a separate download, requested only once the player has agreed. */
export const ANALYTICS_CLIENT_LOADER = new InjectionToken<AnalyticsClientLoader>(
  'Analytics client loader',
  {
    factory: () => async (settings) =>
      (await import('./posthog-client')).createPostHogClient(settings),
  },
);

/** Sends one report without starting the analytics client. */
export const ANALYTICS_REPORT_SENDER = new InjectionToken<AnalyticsReportSender>(
  'Analytics report sender',
  {
    factory:
      () =>
      async (...report) =>
        (await import('./posthog-client')).sendPostHogReport(...report),
  },
);
