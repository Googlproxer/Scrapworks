import { inspectorLayout } from './inspector-layout';

describe('inspectorLayout', () => {
  it('keeps machines with item buffers in the frame and docks simple equipment to the side', () => {
    for (const kind of [
      'recycler',
      'basic-fabricator',
      'laboratory',
      'extractor',
      'deep-extractor',
      'coal-generator',
      'item-storage',
      'depot-storage',
      'canning-station',
      'nursery',
    ])
      expect(inspectorLayout(kind), kind).toBe('frame');
    for (const kind of [
      'solar-panel',
      'battery',
      'pipe',
      'pipe-junction',
      'water-tank',
      'greenhouse',
      'heated-greenhouse',
      'glasshouse',
      'conveyor',
      'sorter',
    ])
      expect(inspectorLayout(kind), kind).toBe('side');
    expect(inspectorLayout(undefined)).toBe('frame');
  });
});
