import type { WorldView } from '@contracts/world';
import type { TransportData } from '@contracts/transport';
import { factoryProblems } from './factory-problems';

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

  it('reports nothing before the factory exists', () => {
    expect(factoryProblems(null)).toEqual([]);
    expect(factoryProblems({ buildings: [] } as unknown as WorldView)).toEqual([]);
  });
});
