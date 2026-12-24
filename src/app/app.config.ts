import { ApplicationConfig, ErrorHandler, inject, provideAppInitializer } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { PostHogErrorHandler } from './shared/posthog/posthog-error-handler';
import { PostHogService } from './shared/posthog/posthog.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideAppInitializer(() => inject(PostHogService).init()),
    { provide: ErrorHandler, useClass: PostHogErrorHandler },
  ],
};
