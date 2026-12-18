import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import { Simulation } from '@simulation/simulation';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { FactoryProblemsService } from '../../factory-problems/factory-problems.service';
import { FactoryPanelComponent } from './factory-panel.component';

describe('Factory overview', () => {
  it('leads with problems, then power, environment and equipment tiles without machine controls', async () => {
    const sim = new Simulation({
      version: 1,
      id: 'factory-stats',
      grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
      terrain: Array<string>(16).fill('soil'),
      spawn: { x: 1, y: 0, z: 1 },
      deposits: [],
      blockers: [],
    });
    const view = editableView(sim.view);
    sim.dispose();
    const building = {
      id: 'one',
      buildingId: 'recycler' as const,
      position: { x: 3, y: 0, z: 1 },
      cell: { column: 1, row: 0 },
      rotation: 0 as const,
      footprint: { width: 1, depth: 1 },
    };
    view.buildings = [building, { ...building, id: 'two' }];
    const command = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GameRuntimeService,
          useValue: {
            world: signal(view),
            command,
            locatedMachine: signal(null),
            machineDistance: () => null,
          },
        },
        FactoryProblemsService,
      ],
    });
    const fixture = TestBed.createComponent(FactoryPanelComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const headings = [...root.querySelectorAll('h3')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(['Needs attention', 'Environment', 'Power', 'Placed equipment']);
    const tile = root.querySelector<HTMLElement>('[data-equipment] .sw-stat-tile')!;
    expect(tile.textContent?.replace(/\s+/g, ' ').trim()).toBe('Mixed-output recycler: 2');
    expect(tile.title).toBe('Mixed-output recycler');
    // Meters are drawn even with no generation or storage, so nothing appears later.
    expect(root.querySelector('[data-power-load] progress')).not.toBeNull();
    expect(root.querySelector('[data-power-battery] progress')).not.toBeNull();
    expect(root.querySelector('[data-power-load]')?.textContent).toContain('0 W / 0 W');
    // Only the ? help buttons are interactive; machine controls stay in the inspector.
    const controls = [...root.querySelectorAll('button, input, select')];
    expect(controls.map((control) => control.getAttribute('aria-label'))).toEqual([
      'Environment help',
      'Power help',
    ]);
    expect(root.textContent).not.toContain('Machine inspection');
    expect(command).not.toHaveBeenCalled();
    expect((await axe.run(root)).violations).toEqual([]);
  });
});
