import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import { ErrorReportComponent } from './error-report.component';

describe('ErrorReportComponent', () => {
  it('sends the error once it arrives, allows another try after a failure, and starts again for a new error', async () => {
    const reportOnce = vi
      .fn<(error: unknown) => Promise<void>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [{ provide: AnalyticsService, useValue: { reportOnce } }],
    });
    const fixture = TestBed.createComponent(ErrorReportComponent);
    const error = new Error('Scene failed');
    fixture.componentRef.setInput('error', error);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('button')!;

    const status = () => root.querySelector('[role=status]')!.textContent?.trim();

    const height = root.offsetHeight;
    expect((await axe.run(root)).violations).toEqual([]);
    expect(status()).toBe('');

    button.click();
    await vi.waitFor(() => expect(status()).toContain('could not be sent'));
    button.click();
    await vi.waitFor(() => expect(status()).toBe('Report sent. Thank you.'));
    expect(root.offsetHeight).toBe(height);
    button.click();
    await fixture.whenStable();
    expect(reportOnce.mock.calls).toEqual([[error], [error]]);

    fixture.componentRef.setInput('error', new Error('Another'));
    await fixture.whenStable();
    expect(status()).toBe('');
  });
});
