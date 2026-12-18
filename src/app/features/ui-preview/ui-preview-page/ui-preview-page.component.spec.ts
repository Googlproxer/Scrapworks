import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import axe from 'axe-core';
import { userEvent } from 'vitest/browser';
import { developmentRoutes } from '../../../development.routes.development';
import { GAME_CLIENT_LOADER } from '../../game/game-client-factory';
import { SIMULATION_PORT_FACTORY } from '../../game/simulation-port-factory';

describe('Development UI previews', () => {
  const launchRenderer = vi.fn();
  const startWorker = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(developmentRoutes),
        { provide: GAME_CLIENT_LOADER, useValue: launchRenderer },
        { provide: SIMULATION_PORT_FACTORY, useValue: startWorker },
      ],
    });
  });

  it('opens the workshop Research tab directly and updates the URL without remounting the fixture', async () => {
    const harness = await RouterTestingHarness.create(
      '/dev/ui/field-kit?fixture=workshop&tab=research',
    );
    const root = harness.routeNativeElement!;
    const fieldKit = root.querySelector('app-field-kit');
    expect(root.querySelector('#research-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('.research-queue')?.textContent).toContain('Mechanical assembly');
    expect((await axe.run(root)).violations).toEqual([]);

    root.querySelector<HTMLButtonElement>('#factory-tab')!.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/dev/ui/field-kit?fixture=workshop&tab=factory');
    expect(root.querySelector('app-field-kit')).toBe(fieldKit);
    expect(root.querySelector('#factory-panel')?.textContent).toContain('Shoreline');
    expect(launchRenderer).not.toHaveBeenCalled();
    expect(startWorker).not.toHaveBeenCalled();
  });

  it('defaults to the starting HUD and resets local controls when changing fixtures', async () => {
    const harness = await RouterTestingHarness.create('/dev/ui');
    const router = TestBed.inject(Router);
    const root = harness.routeNativeElement!;
    expect(router.url).toBe('/dev/ui/hud');
    expect(root.querySelectorAll('app-placeable-toolbar [data-slot]')).toHaveLength(8);
    expect((await axe.run(root)).violations).toEqual([]);

    const guide = root.querySelector<HTMLButtonElement>('.guide-toggle')!;
    guide.click();
    await harness.fixture.whenStable();
    expect(guide.getAttribute('aria-expanded')).toBe('false');
    root.querySelector<HTMLAnchorElement>('a[href$="fixture=workshop"]')!.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/dev/ui/hud?fixture=workshop');
    expect(root.querySelector('.guide-toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('[data-placement-rejection]')?.textContent).toContain(
      'This space is occupied.',
    );
    const alerts = root.querySelector<HTMLElement>('[data-alerts]')!;
    expect(alerts.querySelector('.count')?.textContent).toBe('3');
    expect(alerts.querySelector('img')?.getAttribute('src')).toContain('hud-alert.svg');
    const strip = root.querySelector('.status-strip')!.getBoundingClientRect();
    alerts.click();
    await harness.fixture.whenStable();
    expect(alerts.getAttribute('aria-expanded')).toBe('true');
    const panel = root.querySelector<HTMLElement>('[data-problems-panel]')!;
    expect(panel.querySelectorAll('[data-problem]')).toHaveLength(3);
    // The list overlays the world below the strip without moving it.
    expect(root.querySelector('.status-strip')!.getBoundingClientRect()).toEqual(strip);
    expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(strip.bottom);
    expect((await axe.run(root)).violations).toEqual([]);
    panel
      .querySelector('button')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await harness.fixture.whenStable();
    expect(root.querySelector('[data-problems-panel]')).toBeNull();
    expect(document.activeElement).toBe(alerts);
    expect(root.querySelector('[data-weather] img')?.getAttribute('src')).toMatch(/weather-/);
    for (const id of ['research', 'minifab']) {
      const row = root.querySelector<HTMLButtonElement>(`[data-activity="${id}"] button`)!;
      const plate = row.getBoundingClientRect();
      const track = row.querySelector('progress')!.getBoundingClientRect();
      // The track stays inside the plate's 12 px rim.
      expect(track.left - plate.left).toBeGreaterThanOrEqual(12);
      expect(plate.right - track.right).toBeGreaterThanOrEqual(12);
      expect(plate.bottom - track.bottom).toBeGreaterThanOrEqual(12);
    }
    expect(root.querySelector('[data-clock]')?.textContent).toContain('Day 1');
    expect(root.querySelector('app-controls-overlay')).toBeNull();
    const help = root.querySelector<HTMLButtonElement>('[data-controls-help]')!;
    help.click();
    await harness.fixture.whenStable();
    expect(help.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('app-controls-overlay')?.textContent).toContain('Toggle salvage');
    expect((await axe.run(root)).violations).toEqual([]);
    help.click();
    await harness.fixture.whenStable();

    await harness.navigateByUrl('/dev/ui/field-kit?fixture=missing&tab=missing');
    expect(
      harness.routeNativeElement?.querySelector('#inventory-tab')?.getAttribute('aria-selected'),
    ).toBe('true');
    expect(harness.routeNativeElement?.querySelector('.bag .occupied')).toBeNull();
  });

  it('renders the utility inspector, closes on Escape, and returns focus to the reopen control', async () => {
    const harness = await RouterTestingHarness.create('/dev/ui/inspection?fixture=pipe-junction');
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.querySelector('h2')?.textContent).toContain('Pipe junction');
    expect(dialog.querySelector('[aria-label="Water connections"]')?.textContent).toContain(
      'Water tank',
    );
    expect(dialog.querySelector('.overflow-state')?.textContent).toContain('faces west');
    expect((await axe.run(dialog)).violations).toEqual([]);

    await userEvent.keyboard('{Escape}');
    const reopen =
      harness.routeNativeElement!.querySelector<HTMLButtonElement>('[data-preview-reopen]')!;
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement === reopen).toBe(true);
    });
    reopen.click();
    await harness.fixture.whenStable();
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toContain('Pipe junction');

    await harness.navigateByUrl('/dev/ui/hud');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
