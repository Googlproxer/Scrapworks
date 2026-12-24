import { ErrorHandler, inject, Injectable } from '@angular/core';
import { PostHogService } from './posthog.service';

/**
 * Reports errors that Angular catches itself, which never reach the browser's global handlers.
 * Those global errors and rejections are covered by `capture_exceptions` at init.
 */
@Injectable()
export class PostHogErrorHandler extends ErrorHandler {
  private readonly posthog = inject(PostHogService);

  public override handleError(error: unknown): void {
    super.handleError(error);
    this.posthog.posthog?.captureException(error);
  }
}
