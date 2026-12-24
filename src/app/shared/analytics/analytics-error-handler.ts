import { ErrorHandler, inject, Injectable } from '@angular/core';
import { AnalyticsService } from './analytics.service';

/** Reports errors that Angular catches itself, which never reach the browser's global handlers. */
@Injectable()
export class AnalyticsErrorHandler extends ErrorHandler {
  private readonly analytics = inject(AnalyticsService);

  public override handleError(error: unknown): void {
    super.handleError(error);
    this.analytics.captureError(error);
  }
}
