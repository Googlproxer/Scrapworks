import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import { PrivacyBannerComponent } from './privacy-banner.component';

describe('PrivacyBannerComponent', () => {
  it.each([
    ['No thanks', 'declined'],
    ['Allow', 'allowed'],
  ] as const)('records "%s" and says it was answered', async (label, consent) => {
    const setConsent = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [{ provide: AnalyticsService, useValue: { setConsent } }],
    });
    const fixture = TestBed.createComponent(PrivacyBannerComponent);
    const answered = vi.fn();
    fixture.componentInstance.answered.subscribe(answered);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect((await axe.run(root)).violations).toEqual([]);
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === label)!
      .click();
    expect(setConsent).toHaveBeenCalledExactlyOnceWith(consent);
    expect(answered).toHaveBeenCalledOnce();
  });
});
