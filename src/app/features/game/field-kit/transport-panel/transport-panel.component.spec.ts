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
    inspectionOutOfReach: signal(false),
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
  it('retains belt configuration drafts across worker publications without listing connections', async () => {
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
    const panel = fixture.nativeElement as HTMLElement;
    // Connections and deconstruction live in the 3D world, not in this panel.
    expect(panel.querySelector('[aria-label="Material connections"]')).toBeNull();
    expect(panel.textContent).not.toContain('Dismantle');
    expect(panel.querySelector('[data-transport-status]')?.textContent).toContain('Idle');
    expect(panel.querySelector('[aria-label="Items on the belt"]')).not.toBeNull();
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
  it('shows sorter filters without lane buffers, preserves drafts and prevents duplicate filters', async () => {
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
    expect(panel.textContent).toContain('Blocked');
    // A sorter shows only what each output takes, not its lane buffers.
    expect(panel.querySelector('progress')).toBeNull();
    expect(panel.textContent).not.toContain('stored');
    expect(panel.querySelector('section')?.classList.contains('sw-inset')).toBe(false);
    expect((await axe.run(fixture.nativeElement as HTMLElement)).violations).toEqual([]);
    runtime.inspectionOutOfReach.set(true);
    await fixture.whenStable();
    const controls = [
      ...panel.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('select, .actions button'),
    ];
    expect(controls).toHaveLength(5);
    expect(controls.every((control) => control.disabled)).toBe(true);
    runtime.inspectionOutOfReach.set(false);
  });

  it('shows nothing for machines, whose belts are read from the world', async () => {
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
    expect((fixture.nativeElement as HTMLElement).querySelector('section')).toBeNull();
  });
});
