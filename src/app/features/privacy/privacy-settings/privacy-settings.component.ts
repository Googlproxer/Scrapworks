import { DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject } from '@angular/core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';

/** Asks whether to share play data, and lets the player change the answer later. */
@Component({
  host: { class: 'sw-shell sw-dialog' },
  selector: 'app-privacy-settings',
  templateUrl: './privacy-settings.component.html',
  styleUrl: './privacy-settings.component.scss',
})
export class PrivacySettingsComponent {
  private readonly ref = inject(DialogRef);
  protected readonly analytics = inject(AnalyticsService);
  protected readonly current = computed(() => {
    switch (this.analytics.consent()) {
      case 'allowed':
        return 'You are sharing analytics and bug reports.';
      case 'declined':
        return 'You are not sharing anything.';
      default:
        return 'Nothing is shared unless you allow it.';
    }
  });

  protected choose(consent: 'allowed' | 'declined'): void {
    void this.analytics.setConsent(consent);
    this.ref.close();
  }
}
