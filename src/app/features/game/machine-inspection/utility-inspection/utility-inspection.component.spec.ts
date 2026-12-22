import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { Inspection } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';
import { Simulation } from '@simulation/simulation';
import { newMachine } from '@simulation/factory';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { UtilityInspectionComponent } from './utility-inspection.component';

describe('Environmental inspection', () => {
  const world = signal<WorldView | null>(null),
    inspection = signal<Inspection | null>(null),
    selected = signal<string | null>('junction');
  const runtime = {
    world,
    inspection,
    selectedEntityId: selected,
    inspectionOutOfReach: signal(false),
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
      imports: [UtilityInspectionComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
  });
  it('leaves water links and pipe fill to the world and protects junction overflow edits', async () => {
    const view = editableView(world()!);
    view.factory!.environment!.connections = [
      {
        id: 'water-link',
        from: 'junction',
        output: 'right',
        to: 'tank',
        input: 'left',
        bidirectional: true,
      },
    ];
    world.set(view);
    const fixture = TestBed.createComponent(UtilityInspectionComponent);
    await fixture.whenStable();
    const panel = fixture.nativeElement as HTMLElement;
    expect(panel.querySelector('[aria-label="Water connections"]')).toBeNull();
    expect(panel.querySelector('[data-water-volume]')).toBeNull();
    expect(panel.querySelector('[data-water-quality]')).not.toBeNull();
    expect(panel.textContent).not.toContain('Connect water');
    expect(panel.textContent).not.toContain('Disconnect water');
    fixture.componentInstance.overflow('west');
    expect(runtime.requestWorkExit).toHaveBeenCalledOnce();
    expect(runtime.command).toHaveBeenCalledWith({
      type: 'fluid-overflow',
      target: 'junction',
      direction: 'west',
    });
    const detail = inspection()!;
    inspection.set({
      ...detail,
      entity: {
        ...detail.entity,
        machine: {
          ...detail.entity.machine!,
          utility: { ...detail.entity.machine!.utility!, overflow: 'west' },
        },
      },
    });
    await fixture.whenStable();
    expect(panel.textContent).toContain('Overflow faces west.');
    expect(panel.querySelector('button[aria-pressed="true"]')?.textContent?.trim()).toBe('west');
    expect((await axe.run(panel)).violations).toEqual([]);
    runtime.inspectionOutOfReach.set(true);
    await fixture.whenStable();
    const choices = [...panel.querySelectorAll<HTMLButtonElement>('.overflow-choices button')];
    expect(choices.every((button) => button.disabled)).toBe(true);
    runtime.inspectionOutOfReach.set(false);
  });
});
