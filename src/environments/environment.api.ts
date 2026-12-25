export interface Environment {
  dev?: true;
  /** Commit this was built from. Absent in development and in builds made outside CI. */
  version?: string;
  /** Absent in development and in builds made without the PostHog settings. */
  analytics?: { readonly token: string; readonly host: string; readonly version: string };
}
