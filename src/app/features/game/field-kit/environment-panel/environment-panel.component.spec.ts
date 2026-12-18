import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { Inspection } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';
import { Simulation } from '@simulation/simulation';
import { newMachine } from '@simulation/factory';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { EnvironmentPanelComponent } from './environment-panel.component';

describe('Environmental inspection', () => {
  const world = signal<WorldView | null>(null),
    inspection = signal<Inspection | null>(null),
    selected = signal<string | null>('junction');
  const runtime = {
    world,
    inspection,
    selectedEntityId: selected,
    requestWorkExit: vi.fn((f: () => void) => f()),
    command: vi.fn(() => ({ status: 'queued' as const })),
  };
  beforeEach(() => {
    const terrain = Array<string>(16).fill('soil');
    terrain[15] = 'water';
    const sim = new Simulation({
      version: 1,
      id: 'environment-ui',
      grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
      terrain,
      spawn: { x: 1, y: 0, z: 1 },
      deposits: [],
      blockers: [],
    });
    const view = editableView(sim.view);
    sim.dispose();
    view.buildings = [
      {
        id: 'junction',
        buildingId: 'pipe-junction',
        cell: { column: 1, row: 1 },
        position: { x: 3, y: 0, z: 3 },
        rotation: 0,
        footprint: { width: 1, depth: 1 },
      },
      {
        id: 'tank',
        buildingId: 'water-tank',
        cell: { column: 2, row: 1 },
        position: { x: 5, y: 0, z: 3 },
        rotation: 0,
        footprint: { width: 1, depth: 1 },
      },
    ];
    world.set(view);
    selected.set('junction');
    inspection.set({
      id: 'junction',
      tick: 0,
      entity: {
        id: 'junction',
        kind: 'building',
        building: view.buildings[0],
        machine: newMachine('pipe-junction', 'junction', null),
      },
    });
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [EnvironmentPanelComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
  });
  it('shows health, restoration and source quality as labelled meters, keeps prose in help and passes AXE', async () => {
    const fixture = TestBed.createComponent(EnvironmentPanelComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const help = root.querySelector('[aria-label="Environment help"]')!;
    expect(help.getAttribute('aria-description')).toContain('Health persists');
    expect(root.textContent).not.toContain('Health persists');
    expect(root.textContent).toContain('1000.0 L in');
    expect(root.textContent).toContain('quality 0.0%');
    expect(root.textContent).not.toContain('Restore every land and water cell');
    expect(root.querySelectorAll('button, input, select')).toHaveLength(1);
    expect(root.querySelectorAll('progress').length).toBeGreaterThanOrEqual(3);
    expect((await axe.run(root)).violations).toEqual([]);
    const view = editableView(world()!);
    view.factory!.environment!.completed = true;
    view.factory!.environment!.health.fill(100);
    view.factory!.environment!.average = 100;
    view.factory!.environment!.restored = 16;
    world.set(view);
    await fixture.whenStable();
    expect(root.querySelector('[data-restored-area]')?.textContent).toContain('16 / 16 cells');
    expect(root.querySelector('.ecology')).toBeNull();
    expect(root.textContent).toContain('quality 100.0%');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('keeps local habitat feedback anchored across recovery states and wading', async () => {
    const fixture = TestBed.createComponent(EnvironmentPanelComponent);
    const root = fixture.nativeElement as HTMLElement;
    root.style.inlineSize = '310px';
    const view = editableView(world()!);
    const env = view.factory!.environment!;
    env.landscapeHealth = { full: true, chunks: {}, landArea: 48, waterArea: 16, restoredArea: 0 };
    let ratesTop: number | undefined;
    for (const [status, text] of [
      ['recovering', '6.0 percentage points'],
      ['polluted', 'emissions paused'],
      ['waiting', 'Restore neighbouring'],
      ['ceiling', 'Natural limit'],
      ['industrial', 'equipment to reach'],
      ['seeding', 'can seed'],
      ['water', 'East Lake'],
      ['unmeasured', 'Land health is unavailable'],
    ] as const) {
      env.localEcology =
        status === 'water'
          ? { habitat: 'water', source: 'east-lake', quality: 72 }
          : status === 'unmeasured'
            ? { habitat: 'shoreline', status }
            : { habitat: 'valley', health: 34, status, pointsPerMinute: 6 };
      world.set(structuredClone(view));
      await fixture.whenStable();
      const section = root.querySelector('.ecology')!;
      expect(section.textContent).toContain(text);
      if (status === 'water') expect(section.textContent).toContain('72.0%');
      // Every local status fits the reserved rows, so the sections below never move.
      const y = root.querySelector('[data-environment-rates]')!.getBoundingClientRect().top;
      ratesTop ??= y;
      expect(y).toBe(ratesTop);
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
      if (status === 'unmeasured') {
        expect(section.querySelector('strong')?.textContent).toBe('Shoreline');
        expect(section.textContent).not.toContain('Wading');
      }
      if (status === 'water' || status === 'recovering' || status === 'unmeasured')
        expect((await axe.run(root)).violations).toEqual([]);
    }
  });
});
