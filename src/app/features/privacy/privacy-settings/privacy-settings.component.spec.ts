import { DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import { PrivacySettingsComponent } from './privacy-settings.component';

describe('PrivacySettingsComponent', () => {
  it.each([
    ['No thanks', 'declined'],
    ['Allow', 'allowed'],
  ] as const)('records "%s" and closes', async (label, consent) => {
    const analytics = {
      consent: signal('unanswered'),
      team: signal(false),
      error: signal(null),
      setConsent: vi.fn(async () => undefined),
    };
    const close = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: AnalyticsService, useValue: analytics },
        { provide: DialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(PrivacySettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Nothing is shared unless you allow it.');
    expect((await axe.run(root)).violations).toEqual([]);
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === label)!
      .click();
    expect(analytics.setConsent).toHaveBeenCalledExactlyOnceWith(consent);
    expect(close).toHaveBeenCalledOnce();
  });
});
