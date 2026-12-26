import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { WaterFlow } from '@contracts/environment';
import type { MachineKind } from '@contracts/factory';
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
    machineInspectionId: selected,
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

  const inspectWater = (kind: MachineKind, litres: number, flow: WaterFlow) => {
    const detail = inspection()!;
    const machine = newMachine(kind, 'junction', null);
    machine.utility!.water = [{ source: 'lake:15', volume: litres, quality: 100 }];
    inspection.set({
      ...detail,
      flow,
      entity: {
        ...detail.entity,
        building: { ...detail.entity.building!, buildingId: kind },
        machine,
      },
    });
  };

  it('tells a full buffer with water running through it from one that has stopped', async () => {
    inspectWater('water-treatment', 24, { in: 3.2, out: 3.2 });
    const fixture = TestBed.createComponent(UtilityInspectionComponent);
    await fixture.whenStable();
    const panel = fixture.nativeElement as HTMLElement;

    const line = (side: string) => panel.querySelector<HTMLElement>(`[data-water-flow="${side}"]`)!;

    const status = () => panel.querySelector('[data-hydraulic-status]')!.textContent;

    expect(panel.querySelector('[data-water-volume]')?.textContent).toContain('24.0 / 24.0 L');
    expect(line('out').textContent).toContain('3.2 L/s');
    expect(line('out').querySelector('progress')!.value).toBeCloseTo(3.2);
    expect(line('out').querySelector('.sw-flow-moving')).not.toBeNull();
    expect(status()).toBe('Water is flowing.');
    expect((await axe.run(panel)).violations).toEqual([]);
    const height = panel.getBoundingClientRect().height;

    inspectWater('water-treatment', 24, { in: 0, out: 0 });
    await fixture.whenStable();
    expect(line('out').textContent).toContain('0.00 L/s');
    expect(panel.querySelector('.sw-flow-moving')).toBeNull();
    expect(status()).toContain('Buffer full and nothing is flowing');
    expect(panel.getBoundingClientRect().height).toBe(height);
  });

  it.each([
    { kind: 'water-pump', sides: ['out'] },
    { kind: 'greenhouse', sides: ['in'] },
    { kind: 'coal-generator', sides: ['in'] },
    { kind: 'water-return', sides: ['in'] },
    { kind: 'water-tank', sides: ['in', 'out'] },
    { kind: 'pipe', sides: ['through'] },
    { kind: 'pipe-junction', sides: ['through'] },
  ] as const)('shows the sides of a $kind that water can cross', async ({ kind, sides }) => {
    inspectWater(kind, 6, { in: 0.2, out: 0 });
    const fixture = TestBed.createComponent(UtilityInspectionComponent);
    await fixture.whenStable();
    const lines = (fixture.nativeElement as HTMLElement).querySelectorAll('[data-water-flow]');
    expect([...lines].map((line) => line.getAttribute('data-water-flow'))).toEqual(sides);
    if (kind !== 'water-pump') expect(lines[0].textContent).toContain('0.20 L/s');
  });
});
