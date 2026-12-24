import { Component, inject, input, linkedSignal } from '@angular/core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';

type ReportStatus = 'offered' | 'sending' | 'sent' | 'failed';

/** Lets a player who does not share play data send the error that stopped the game, once. */
@Component({
  selector: 'app-error-report',
  templateUrl: './error-report.component.html',
  styleUrl: './error-report.component.scss',
})
export class ErrorReportComponent {
  private readonly analytics = inject(AnalyticsService);
  public readonly error = input.required<unknown>();
  /** A new error can be reported again. */
  protected readonly status = linkedSignal<unknown, ReportStatus>({
    source: this.error,
    computation: () => 'offered',
  });

  protected async send(): Promise<void> {
    const error = this.error();
    // The button stays focusable, so a second press has to be ignored here.
    if (this.status() === 'sending' || this.status() === 'sent') return;
    this.status.set('sending');
    const result = await this.analytics.reportOnce(error).then(
      () => 'sent' as const,
      () => 'failed' as const,
    );
    if (this.error() === error) this.status.set(result);
  }
}
