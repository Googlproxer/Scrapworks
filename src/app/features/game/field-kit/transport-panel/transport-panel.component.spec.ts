import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { Inspection } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';
import { Simulation } from '@simulation/simulation';
import { emptyTransport } from '@content/transport';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { TransportPanelComponent } from './transport-panel.component';

describe('Transport inspection', () => {
  const world = signal<WorldView | null>(null),
    inspection = signal<Inspection | null>(null),
    selected = signal<string | null>('belt');
  const runtime = {
    world,
    inspection,
    selectedEntityId: selected,
    requestWorkExit: vi.fn((f: () => void) => f()),
    command: vi.fn(() => ({ status: 'queued' as const })),
  };
  beforeEach(() => {
    const sim = new Simulation({
      version: 1,
      id: 'transport-ui',
      grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
      terrain: Array<string>(16).fill('soil'),
      spawn: { x: 1, y: 0, z: 1 },
      deposits: [],
      blockers: [],
    });
    const view = editableView(sim.view);
    sim.dispose();
    view.research = ['sorting-logistics'];
    view.buildings = [
      {
        id: 'belt',
        buildingId: 'conveyor',
        cell: { column: 1, row: 1 },
        position: { x: 3, y: 0, z: 3 },
        rotation: 0,
        footprint: { width: 1, depth: 1 },
      },
      {
        id: 'sorter',
        buildingId: 'sorter',
        cell: { column: 1, row: 2 },
        position: { x: 3, y: 0, z: 5 },
        rotation: 0,
        footprint: { width: 1, depth: 1 },
      },
    ];
    world.set(view);
    selected.set('belt');
    inspection.set({
      id: 'belt',
      tick: 0,
      entity: {
        id: 'belt',
        kind: 'building',
        building: view.buildings[0],
        transport: emptyTransport(),
      },
    });
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [TransportPanelComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
  });
  it('shows automatic edges and retains belt configuration drafts across worker publications', async () => {
    const fixture = TestBed.createComponent(TransportPanelComponent);
    await fixture.whenStable();
    const component = fixture.componentInstance;
    const view = editableView(world()!);
    view.factory!.transport!.connections = [
      {
        id: 'edge',
        from: 'belt',
        output: 'front',
        to: 'sorter',
        input: 'back',
        cooldown: 10,
        lastItem: null,
      },
    ];
    world.set(view);
    component.config.update((d) => ({ ...d, turn: 'left' }));
    await fixture.whenStable();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[aria-label="Material connections"]')
        ?.textContent,
    ).toMatch(/Front\s*→.+Back/);
    inspection.update((d) => ({ ...d!, tick: 1, entity: structuredClone(d!.entity) }));
    await fixture.whenStable();
    expect(component.config().turn).toBe('left');
    component.configure();
    expect(runtime.requestWorkExit).toHaveBeenCalledOnce();
    expect(runtime.command).toHaveBeenCalledWith({
      type: 'transport-configure',
      target: 'belt',
      turn: 'left',
      filters: [null, null, null],
    });
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'Connect material ports',
    );
    expect((await axe.run(fixture.nativeElement as HTMLElement)).violations).toEqual([]);
  });
  it('preserves filter drafts, prevents duplicate filters and exposes stable collection/recovery controls', async () => {
    selected.set('sorter');
    inspection.set({
      id: 'sorter',
      tick: 0,
      entity: {
        id: 'sorter',
        kind: 'building',
        building: world()!.buildings[1],
        transport: {
          ...emptyTransport(),
          filters: ['plate', 'wire'],
          units: [{ item: 'plate', lane: 0, progress: 10 }],
          status: 'blocked',
        },
      },
    });
    const fixture = TestBed.createComponent(TransportPanelComponent);
    await fixture.whenStable();
    const c = fixture.componentInstance;
    c.config.update((d) => ({ ...d, front: 'scrap' }));
    inspection.update((d) => ({ ...d!, tick: 2, entity: structuredClone(d!.entity) }));
    await fixture.whenStable();
    expect(c.config().front).toBe('scrap');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('#sorter-front')
        ?.value,
    ).toBe('scrap');
    c.configure();
    expect(runtime.command).toHaveBeenCalledWith({
      type: 'transport-configure',
      target: 'sorter',
      turn: 'straight',
      filters: ['plate', 'wire', 'scrap'],
    });
    c.config.update((d) => ({ ...d, front: 'wire' }));
    await fixture.whenStable();
    expect(c.validFilters()).toBe(false);
    const panel = fixture.nativeElement as HTMLElement;
    const front = panel.querySelector<HTMLSelectElement>('#sorter-front')!;
    const any = Array.from(front.options).find((option) => option.textContent === 'Any')!;
    front.value = any.value;
    front.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    expect(c.validFilters()).toBe(true);
    c.configure();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'transport-configure',
      target: 'sorter',
      turn: 'straight',
      filters: ['plate', 'wire', ANY_TRANSPORT_FILTER],
    });
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('blocked');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('1/4');
    expect((await axe.run(fixture.nativeElement as HTMLElement)).violations).toEqual([]);
  });

  it('names the recycler’s separate inputs and sole output and explains direct connections', async () => {
    selected.set('recycler');
    inspection.set({
      id: 'recycler',
      tick: 0,
      entity: {
        id: 'recycler',
        kind: 'building',
        building: { ...world()!.buildings[0], id: 'recycler', buildingId: 'recycler' },
      },
    });
    const fixture = TestBed.createComponent(TransportPanelComponent);
    await fixture.whenStable();
    const panel = fixture.nativeElement as HTMLElement;
    expect(Array.from(panel.querySelectorAll('dd'), (term) => term.textContent)).toEqual([
      'Back, Back 2, Left, Right',
      'Front',
    ]);
    expect(panel.querySelector('#material-transport-title')?.textContent?.trim()).toBe(
      'Material transport',
    );
    expect(
      panel.querySelector('[aria-label="Material port help"]')?.getAttribute('aria-description'),
    ).toContain('connect automatically');
    expect((await axe.run(panel)).violations).toEqual([]);
  });
});
