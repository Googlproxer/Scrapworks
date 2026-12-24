/** The configuration `ng build` will use, which is production when none is named. */
export function buildConfiguration(args: readonly string[]): string {
  let configuration = 'production';
  for (const [index, argument] of args.entries()) {
    if (argument === '--configuration' || argument === '-c')
      configuration = args[index + 1] ?? configuration;
    else if (argument.startsWith('--configuration='))
      configuration = argument.slice('--configuration='.length);
  }
  return configuration;
}

/**
 * Angular `define` values that switch analytics on. Only a plain production build with both
 * settings in its environment gets them, so development builds never send anything.
 */
export function analyticsDefines(
  configuration: string,
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const token = environment['NG_APP_POSTHOG_PROJECT_TOKEN']?.trim();
  const host = environment['NG_APP_POSTHOG_HOST']?.trim();
  if (configuration !== 'production' || !token || !host) return {};
  return {
    NG_APP_POSTHOG_PROJECT_TOKEN: JSON.stringify(token),
    NG_APP_POSTHOG_HOST: JSON.stringify(host),
    NG_APP_BUILD_VERSION: JSON.stringify(environment['GITHUB_SHA']?.slice(0, 7) || 'local'),
  };
}
