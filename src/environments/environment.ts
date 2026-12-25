import { Environment } from './environment.api';

// `tools/build/build.ts` defines these from its environment. Tests, development builds and
// production builds without the settings leave them undeclared, which switches analytics off.
declare const NG_APP_POSTHOG_PROJECT_TOKEN: string | undefined;
declare const NG_APP_POSTHOG_HOST: string | undefined;
declare const NG_APP_BUILD_VERSION: string | undefined;

const token =
  typeof NG_APP_POSTHOG_PROJECT_TOKEN === 'undefined' ? '' : NG_APP_POSTHOG_PROJECT_TOKEN;
const host = typeof NG_APP_POSTHOG_HOST === 'undefined' ? '' : NG_APP_POSTHOG_HOST;
const version = typeof NG_APP_BUILD_VERSION === 'undefined' ? undefined : NG_APP_BUILD_VERSION;

export const environment: Environment = {
  ...(version ? { version } : {}),
  ...(token && host ? { analytics: { token, host, version: version ?? 'local' } } : {}),
};
