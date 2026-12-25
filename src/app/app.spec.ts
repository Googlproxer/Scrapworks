import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { provideRouter, Router } from '@angular/router';
import { MISSING_FILE_RELOAD } from './shared/loading/missing-file-reload';

describe('App', () => {
  const missing = new TypeError('Failed to fetch dynamically imported module: chunk-OLD.js');
  const reloadForMissingFile = vi.fn<(error: unknown) => boolean>();

  beforeEach(async () => {
    reloadForMissingFile.mockReset().mockReturnValue(false);
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([{ path: 'broken', loadComponent: () => Promise.reject(missing) }]),
        { provide: MISSING_FILE_RELOAD, useValue: reloadForMissingFile },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('keeps loading while the page reloads for a missing file', async () => {
    reloadForMissingFile.mockReturnValue(true);
    const app = TestBed.createComponent(App).componentInstance;
    await expect(TestBed.inject(Router).navigateByUrl('/broken')).rejects.toThrow();
    expect(reloadForMissingFile).toHaveBeenCalledWith(missing);
    expect(app.startupFailed()).toBe(false);
  });

  it('shows the start error when reloading did not help', async () => {
    const app = TestBed.createComponent(App).componentInstance;
    await expect(TestBed.inject(Router).navigateByUrl('/broken')).rejects.toThrow();
    expect(app.startupFailed()).toBe(true);
  });
});
