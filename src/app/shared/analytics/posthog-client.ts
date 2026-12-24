import posthog, { type CaptureResult, type PostHogConfig } from 'posthog-js';
import type { AnalyticsClient, AnalyticsSettings } from './analytics-client';
import type { AnalyticsProperties } from './analytics-events';

const MAX_MESSAGE_LENGTH = 500;

/** Details PostHog adds by itself that the game has no use for. */
const UNUSED_PROPERTIES = [
  '$current_url',
  '$host',
  '$pathname',
  '$raw_user_agent',
  '$referrer',
  '$referring_domain',
  '$timezone',
  '$timezone_offset',
  '$title',
];

/** Everything PostHog could collect by itself is off, whatever the project's own settings say. */
function quietConfig(settings: AnalyticsSettings): Partial<PostHogConfig> {
  return {
    api_host: settings.host,
    person_profiles: 'never',
    autocapture: false,
    rageclick: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    save_referrer: false,
    save_campaign_params: false,
    property_denylist: UNUSED_PROPERTIES,
  };
}

export function createPostHogClient(settings: AnalyticsSettings): AnalyticsClient {
  let sending = true;
  posthog.init(settings.token, {
    ...quietConfig(settings),
    persistence: 'localStorage',
    before_send: (event) => (sending && event ? withoutPrivateDetails(event) : null),
  });
  return {
    capture: (event, properties) => void posthog.capture(event, properties),
    captureError: (error, properties) => void posthog.captureException(error, properties),
    stop: () => {
      sending = false;
      posthog.reset(true);
      posthog.set_config({ disable_persistence: true });
      removeWindowIds(settings.token);
    },
    resume: () => {
      posthog.set_config({ disable_persistence: false });
      posthog.reset(true);
      sending = true;
    },
  };
}

/**
 * Sends one error report for a player who has not agreed to share play data. PostHog only describes
 * the error here: the report is posted directly, so that nothing is stored or retried and the player
 * can be told whether it arrived.
 */
export async function sendPostHogReport(
  settings: AnalyticsSettings,
  error: unknown,
  properties: AnalyticsProperties,
): Promise<void> {
  const name = `report-${crypto.randomUUID()}`;
  let report: CaptureResult | null = null;
  const reporter = posthog.init(
    settings.token,
    {
      ...quietConfig(settings),
      persistence: 'memory',
      persistence_name: name,
      before_send: (event) => {
        if (event?.event === '$exception') report = withoutPrivateDetails(event);
        return null;
      },
    },
    name,
  );
  try {
    reporter.captureException(error, properties);
  } finally {
    removeWindowIds(name);
  }
  if (!report) throw new Error('The error could not be described.');
  const { event, properties: details, timestamp } = report as CaptureResult;
  const response = await fetch(new URL('/i/v0/e/', settings.host), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: settings.token,
      distinct_id: details['distinct_id'],
      event,
      properties: details,
      timestamp,
    }),
  });
  if (!response.ok) throw new Error(`The report was refused (${response.status}).`);
}

/** PostHog leaves its window IDs behind until the tab closes. */
function removeWindowIds(name: string): void {
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith(`ph_${name}_`)) sessionStorage.removeItem(key);
}

function withoutPrivateDetails(event: CaptureResult): CaptureResult {
  const properties = event.properties;
  // Skips the city and country lookup. The project itself is set to discard the address.
  properties['$geoip_disable'] = true;
  // Where the visit came from is added after `property_denylist` has been applied.
  for (const name of Object.keys(properties))
    if (name.startsWith('$session_entry_')) delete properties[name];
  const exceptions: unknown = properties['$exception_list'];
  if (Array.isArray(exceptions))
    for (const exception of exceptions as { value?: unknown }[])
      if (typeof exception.value === 'string')
        exception.value = exception.value.slice(0, MAX_MESSAGE_LENGTH);
  return event;
}
