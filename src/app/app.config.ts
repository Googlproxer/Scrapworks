import { ApplicationConfig, ErrorHandler } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { AnalyticsErrorHandler } from './shared/analytics/analytics-error-handler';

export const appConfig: ApplicationConfig = {
  providers: [provideRouter(routes), { provide: ErrorHandler, useClass: AnalyticsErrorHandler }],
};
