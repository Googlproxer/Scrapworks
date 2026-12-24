import { Service } from '@angular/core';
import { environment } from '@environments/environment';
import posthog from 'posthog-js';

@Service()
export class PostHogService {
  private initialized = false;

  /** The initialized client, or null when PostHog is not configured. */
  public get posthog(): typeof posthog | null {
    return this.initialized ? posthog : null;
  }

  public init(): void {
    if (this.initialized) return;

    const token = environment.postHogToken?.trim();
    const host = environment.postHogHost?.trim();
    if (!token || !host) {
      if (environment.dev) {
        const variable = token ? 'NG_APP_POSTHOG_HOST' : 'NG_APP_POSTHOG_PROJECT_TOKEN';
        console.error(
          `${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`,
        );
      }
      return;
    }

    posthog.init(token, {
      api_host: host,
      defaults: '2026-08-30',
      capture_exceptions: true,
      // Only explicit posthog.logger calls are sent as logs; console output is not forwarded here.
      logs: {
        serviceName: 'scrapworks-web',
        environment: environment.dev ? 'development' : 'production',
      },
    });
    this.initialized = true;
  }
}
