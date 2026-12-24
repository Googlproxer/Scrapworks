import { Component, inject, output } from '@angular/core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';

/** Asks whether to share play data without holding up the menu, and stays until answered. */
@Component({
  host: { class: 'sw-hud-panel', role: 'region', 'aria-label': 'Share play data' },
  selector: 'app-privacy-banner',
  templateUrl: './privacy-banner.component.html',
  styleUrl: './privacy-banner.component.scss',
})
export class PrivacyBannerComponent {
  private readonly analytics = inject(AnalyticsService);
  public readonly answered = output();

  protected choose(consent: 'allowed' | 'declined'): void {
    void this.analytics.setConsent(consent);
    this.answered.emit();
  }
}
