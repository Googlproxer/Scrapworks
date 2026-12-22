import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { VehicleData } from '@contracts/vehicle';
import type { WorldView } from '@contracts/world';
import { Simulation } from '@simulation/simulation';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { VehicleInspectionComponent } from './vehicle-inspection.component';

describe('Vehicle inspection', () => {
  const world = signal<WorldView | null>(null);
  const runtime = {
    world,
    inspection: signal(null),
    machineInspectionId: signal('vehicle-3'),
    inspectionOutOfReach: signal(false),
    requestWorkExit: vi.fn((f: () => void) => f()),
    command: vi.fn(() => ({ status: 'queued' as const, sequence: 1, generation: 0 })),
  };

  const vehicle = (driven: boolean): VehicleData => ({
    model: 'scrap-buggy',
    driven,
    cargo: {
      slots: [{ item: 'plate', quantity: 6 }, null, null, null, null, null, null, null],
    },
  });

  beforeEach(() => {
    const sim = new Simulation({
      version: 1,
      id: 'vehicle-ui',
      grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
      terrain: Array<string>(16).fill('soil'),
      spawn: { x: 1, y: 0, z: 1 },
      deposits: [],
      blockers: [],
    });
    world.set(editableView(sim.view));
    sim.dispose();
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [VehicleInspectionComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
  });

  it('enters, leaves and flips the buggy, and shows its cargo hold beside the bag', async () => {
    const fixture = TestBed.createComponent(VehicleInspectionComponent);
    fixture.componentRef.setInput('target', 'vehicle-3');
    fixture.componentRef.setInput('vehicle', vehicle(false));
    fixture.detectChanges();
    const panel = fixture.nativeElement as HTMLElement;

    const buttons = () => [...panel.querySelectorAll<HTMLButtonElement>('.seat-actions button')];

    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Drive', 'Set upright']);
    expect(panel.querySelector('[aria-label="Cargo slots"]')).not.toBeNull();
    expect(panel.querySelector('.sw-meter-value')?.textContent).toContain('1 / 8 slots');
    buttons()[0].click();
    buttons()[1].click();
    expect(runtime.command.mock.calls).toEqual([
      [{ type: 'vehicle-enter', target: 'vehicle-3' }],
      [{ type: 'vehicle-recover', target: 'vehicle-3' }],
    ]);
    fixture.componentRef.setInput('vehicle', vehicle(true));
    fixture.detectChanges();
    expect(buttons()[0].textContent?.trim()).toBe('Get out');
    buttons()[0].click();
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'vehicle-exit' });
    expect((await axe.run(panel)).violations).toEqual([]);
    runtime.inspectionOutOfReach.set(true);
    fixture.detectChanges();
    expect(buttons().every((button) => button.disabled)).toBe(true);
    runtime.inspectionOutOfReach.set(false);
  });
});
