import { Environment } from './environment.api';
import { postHogEnvironment } from './environment.posthog';

export const environment: Environment = {
  dev: true,
  ...postHogEnvironment,
};
