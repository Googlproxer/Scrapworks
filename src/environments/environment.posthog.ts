import { Environment } from './environment.api';

// Set by tools/build/build.ts and tools/scenes/dev.ts from `.env` or the shell. Tests and raw CLI
// runs leave them undeclared.
declare const NG_APP_POSTHOG_PROJECT_TOKEN: string | undefined;
declare const NG_APP_POSTHOG_HOST: string | undefined;

export const postHogEnvironment: Pick<Environment, 'postHogToken' | 'postHogHost'> = {
  postHogToken:
    typeof NG_APP_POSTHOG_PROJECT_TOKEN === 'undefined' ? undefined : NG_APP_POSTHOG_PROJECT_TOKEN,
  postHogHost: typeof NG_APP_POSTHOG_HOST === 'undefined' ? undefined : NG_APP_POSTHOG_HOST,
};
