export interface Environment {
  dev?: true;
  /** Absent in development and in builds made without the PostHog settings. */
  analytics?: { readonly token: string; readonly host: string; readonly version: string };
}
