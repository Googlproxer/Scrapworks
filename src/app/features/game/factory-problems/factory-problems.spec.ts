import type { WorldView } from '@contracts/world';
import type { TransportData } from '@contracts/transport';
import type { Inspection } from '@contracts/simulation';
import { MACHINE_ADVICE, machineAdvice } from '../field-kit/machine-advice';
import { factoryProblems, PROBLEM_REASONS, withoutRepeatedJams } from './factory-problems';

const segment = (id: string, status: TransportData['status']) => ({
  id,
  turn: 'straight' as const,
  filters: [null, null] as [null, null],
  units: [],
  status,
});

describe('factoryProblems', () => {
  it('combines machine alerts with belts holding items nothing accepts', () => {
    const world = {
      buildings: [{ id: 'sorter-1', buildingId: 'sorter' }],
      factory: {
        alerts: [{ id: 'recycler-1', buildingId: 'recycler', status: 'no-power' }],
        transport: {
          connections: [],
          segments: [
            segment('sorter-1', 'incompatible'),
            segment('belt-2', 'blocked'),
            segment('belt-3', 'disconnected'),
            segment('belt-4', 'moving'),
          ],
        },
      },
    } as unknown as WorldView;
    expect(factoryProblems(world)).toEqual([
      { id: 'recycler-1', buildingId: 'recycler', status: 'no-power' },
      { id: 'sorter-1', buildingId: 'sorter', status: 'incompatible' },
    ]);
  });

  it('names an extractor on a sealed deposit and says how to open it', () => {
    const world = {
      buildings: [],
      factory: {
        alerts: [{ id: 'extractor-1', buildingId: 'extractor', status: 'needs-restoration' }],
      },
    } as unknown as WorldView;
    expect(factoryProblems(world)).toEqual([
      { id: 'extractor-1', buildingId: 'extractor', status: 'needs-restoration' },
    ]);
    expect(PROBLEM_REASONS['needs-restoration']).toBe('Needs restoration');
    const extractor = {
      building: { buildingId: 'extractor' },
      machine: { enabled: true, status: 'needs-restoration' },
    } as unknown as Inspection['entity'];
    expect(machineAdvice(extractor, null)).toBe(MACHINE_ADVICE.needsRestoration);
  });

  describe('withoutRepeatedJams', () => {
    const feeding = (from: string, to: string) =>
      ({ factory: { transport: { connections: [{ from, to }] } } }) as unknown as WorldView;

    const belt = { id: 'belt-1', buildingId: 'conveyor', status: 'incompatible' } as const;
    const machine = { id: 'press-1', buildingId: 'press', status: 'missing-input' } as const;
    const sorter = { id: 'sorter-1', buildingId: 'sorter', status: 'incompatible' } as const;

    it('hides a jammed belt while the machine it feeds is listed', () => {
      const world = feeding('belt-1', 'press-1');
      expect(withoutRepeatedJams([belt, machine], world)).toEqual([machine]);
      expect(withoutRepeatedJams([belt], world)).toEqual([belt]);
    });

    it('keeps a jammed belt when the listed machine is not the one it feeds', () => {
      expect(withoutRepeatedJams([belt, machine], feeding('belt-1', 'press-2'))).toEqual([
        belt,
        machine,
      ]);
    });

    it('shows a sorter jam as the sorter alone', () => {
      expect(withoutRepeatedJams([belt, sorter], feeding('belt-1', 'sorter-1'))).toEqual([sorter]);
      expect(withoutRepeatedJams([machine, sorter], feeding('sorter-1', 'press-1'))).toEqual([
        machine,
        sorter,
      ]);
    });

    it('calls the problem a jam', () => {
      expect(PROBLEM_REASONS.incompatible).toBe('Jammed');
    });
  });

  it('reports nothing before the factory exists', () => {
    expect(factoryProblems(null)).toEqual([]);
    expect(factoryProblems({ buildings: [] } as unknown as WorldView)).toEqual([]);
  });
});
