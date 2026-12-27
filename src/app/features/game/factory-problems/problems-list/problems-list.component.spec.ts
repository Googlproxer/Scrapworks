import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { FactorySummary } from '@contracts/factory';
import type { WorldView } from '@contracts/world';
import { GameRuntimeService } from '../../game-runtime.service';
import { FactoryProblemsService } from '../factory-problems.service';
import { ProblemsListComponent } from './problems-list.component';

function view(alerts: FactorySummary['alerts']): WorldView {
  return {
    tick: 500,
    buildings: [
      { id: 'hidden', buildingId: 'extractor' },
      { id: 'far', buildingId: 'extractor' },
      { id: 'near', buildingId: 'recycler' },
    ],
    factory: { alerts, transport: { connections: [], segments: [] } },
  } as unknown as WorldView;
}

describe('Problems list', () => {
  const world = signal<WorldView | null>(null);
  const located = signal<string | null>(null);
  const distances: Record<string, number> = { hidden: 60, far: 23.6, near: 1.2 };
  const runtime = {
    world,
    locatedMachine: located,
    locateMachine: vi.fn((id: string | null) => located.set(id === located() ? null : id)),
    machineOnScreen: (id: string) => id !== 'hidden',
    machineDistance: (id: string) => distances[id] ?? null,
    requestWorkExit: vi.fn((continuation: () => void) => continuation()),
    fieldKitOpen: signal(false),
    toggleFieldKit: vi.fn(),
    openMachineInspection: vi.fn(),
  };

  beforeEach(() => {
    located.set(null);
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [{ provide: GameRuntimeService, useValue: runtime }, FactoryProblemsService],
    });
  });

  it('lists problems nearest first with Locate and Inspect inside their plates', async () => {
    world.set(
      view([
        { id: 'hidden', buildingId: 'extractor', status: 'depleted' },
        { id: 'far', buildingId: 'extractor', status: 'depleted' },
        { id: 'near', buildingId: 'recycler', status: 'blocked' },
      ]),
    );
    const fixture = TestBed.createComponent(ProblemsListComponent);
    const acted = vi.fn();
    fixture.componentInstance.acted.subscribe(acted);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-problem]')];

    const text = (row: HTMLElement) =>
      ['.problem-name', '.problem-reason', '.problem-distance']
        .map((part) => row.querySelector(part)?.textContent?.trim())
        .join(' ');

    expect(rows.map(text)).toEqual([
      'Mixed-output recycler Output blocked 1 m',
      'Extractor Depleted 24 m',
      'Extractor Depleted 60 m',
    ]);
    const [nearInspect, farInspect, hiddenInspect] = rows.map((row) =>
      row.querySelector<HTMLButtonElement>('[data-inspect]'),
    );
    expect(nearInspect?.disabled).toBe(false);
    expect(farInspect?.disabled).toBe(false);
    expect(hiddenInspect?.disabled).toBe(true);
    expect(hiddenInspect?.title).toBe('Bring this Extractor into view to inspect');
    for (const button of root.querySelectorAll('button')) {
      const plate = button.getBoundingClientRect();
      const icon = button.querySelector('img')!.getBoundingClientRect();
      expect(plate.width).toBe(48);
      expect(icon.left - plate.left).toBeGreaterThanOrEqual(12);
      expect(plate.bottom - icon.bottom).toBeGreaterThanOrEqual(12);
    }
    expect((await axe.run(root)).violations).toEqual([]);

    const locate = rows[1].querySelector<HTMLButtonElement>('[data-locate]')!;
    const before = locate.getBoundingClientRect();
    locate.click();
    await fixture.whenStable();
    expect(runtime.locateMachine).toHaveBeenCalledWith('far');
    expect(acted).toHaveBeenCalledTimes(1);
    expect(locate.getAttribute('aria-pressed')).toBe('true');
    expect(locate.getBoundingClientRect()).toEqual(before);

    nearInspect!.click();
    expect(runtime.openMachineInspection).toHaveBeenCalledWith('near');

    // The beacon goes once the located machine recovers.
    world.set(view([{ id: 'near', buildingId: 'recycler', status: 'blocked' }]));
    await fixture.whenStable();
    expect(located()).toBeNull();
  });

  it('closes the Field Kit before locating from the Factory tab', () => {
    world.set(view([{ id: 'far', buildingId: 'extractor', status: 'depleted' }]));
    runtime.fieldKitOpen.set(true);
    TestBed.inject(FactoryProblemsService).locate('far');
    expect(runtime.toggleFieldKit).toHaveBeenCalledTimes(1);
    expect(located()).toBe('far');
    runtime.fieldKitOpen.set(false);
  });

  it('shows an all-clear row when nothing needs attention', async () => {
    world.set(view([]));
    const fixture = TestBed.createComponent(ProblemsListComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-all-clear]')?.textContent).toContain('Everything is running');
    expect(root.querySelectorAll('button')).toHaveLength(0);
  });

  it('lists the nearest problems of a stalled huge factory and counts the rest', async () => {
    const onScreen = vi.spyOn(runtime, 'machineOnScreen');
    world.set(
      view([
        ...Array.from({ length: 200 }, (_, at) => ({
          id: `extractor-${at}`,
          buildingId: 'extractor' as const,
          status: 'no-power' as const,
        })),
        { id: 'near', buildingId: 'recycler', status: 'blocked' },
      ]),
    );
    const fixture = TestBed.createComponent(ProblemsListComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('[data-problem]')).toHaveLength(50);
    expect(root.querySelector('.problem-name')?.textContent?.trim()).toBe('Mixed-output recycler');
    expect(root.querySelector('[data-more]')?.textContent?.trim()).toBe('151 more further away');
    expect(TestBed.inject(FactoryProblemsService).count()).toBe(201);
    expect(onScreen).toHaveBeenCalledTimes(50);
    expect((await axe.run(root)).violations).toEqual([]);
    onScreen.mockRestore();
  });

  it('keeps a jammed belt listed until the alert of the machine it feeds has settled', () => {
    const jammed = (tick: number, alerts: FactorySummary['alerts']) =>
      ({
        tick,
        buildings: [{ id: 'belt', buildingId: 'conveyor' }],
        factory: {
          alerts,
          transport: {
            connections: [{ from: 'belt', to: 'near' }],
            segments: [],
            jams: [{ id: 'belt', buildingId: 'conveyor' }],
          },
        },
      }) as unknown as WorldView;

    const starved = [{ id: 'near', buildingId: 'recycler', status: 'missing-input' }] as const;
    const problems = TestBed.inject(FactoryProblemsService);

    const ids = () => problems.rows().map((row) => row.id);

    world.set(jammed(500, []));
    expect(ids()).toEqual(['belt']);
    world.set(jammed(510, starved));
    expect(ids()).toEqual(['belt']);
    world.set(jammed(610, starved));
    expect(ids()).toEqual(['near']);
    expect(problems.count()).toBe(1);
    world.set(jammed(611, []));
    expect(ids()).toEqual(['belt']);
  });
});
