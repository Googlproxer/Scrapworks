import { newMachine } from '@simulation/factory';
import type { PowerNetworkSummary } from '@contracts/factory';
import type { Inspection } from '@contracts/simulation';
import type { MachineKind, MachineData } from '@contracts/factory';
import { machineNetwork, machinesOnNetwork, machineStatusLine } from './machine-status';

const network = (id: string, members: string[]): PowerNetworkSummary => ({
  id,
  members,
  sources: { 'solar-panel': 1 },
  available: 100,
  requested: 120,
  used: 100,
  curtailed: 0,
  stored: 0,
  capacity: 0,
});

function entity(kind: MachineKind, overrides: Partial<MachineData> = {}): Inspection['entity'] {
  return {
    id: 'machine-1',
    kind: 'building',
    building: {
      id: 'machine-1',
      buildingId: kind,
      position: { x: 0, y: 0, z: 0 },
      cell: { column: 0, row: 0 },
      footprint: { width: 1, depth: 1 },
      rotation: 0,
    },
    machine: { ...newMachine(kind, 'machine-1', null), ...overrides },
  };
}

const name = (item: string) => ({ scrap: 'Mixed scrap', plate: 'Metal plate' })[item] ?? item;

describe('machineNetwork', () => {
  it('names the wired network that holds a machine in the simulation order', () => {
    const networks = [network('a', ['solar-a', 'x']), network('b', ['solar-b', 'machine-1'])];
    expect(machineNetwork(networks, 'machine-1')?.name).toBe('Network 2');
    expect(machineNetwork(networks, 'loose')).toBeNull();
    expect(machineNetwork(undefined, 'machine-1')).toBeNull();
  });

  it('counts the machines on a network without the pylons between them', () => {
    const pylon = { ...entity('power-pylon').building!, id: 'pylon' };
    const line = network('a', ['solar-a', 'pylon', 'machine-1']);
    expect(machinesOnNetwork(line, [pylon, entity('recycler').building!])).toBe(2);
    expect(machinesOnNetwork(line)).toBe(3);
  });
});

describe('machineStatusLine', () => {
  it('gives an alert reason for each stopped state', () => {
    const wired = machineNetwork([network('a', ['machine-1'])], 'machine-1');
    expect(
      machineStatusLine(entity('recycler', { status: 'blocked' }), null, undefined, name),
    ).toEqual({ label: 'Output blocked', reason: 'output full', tone: 'alert' });
    expect(
      machineStatusLine(entity('recycler', { status: 'no-power' }), null, undefined, name).reason,
    ).toBe('not wired to a power source');
    expect(
      machineStatusLine(entity('recycler', { status: 'no-power' }), wired, undefined, name).reason,
    ).toBe('Network 1 is short of power');
    expect(
      machineStatusLine(entity('recycler', { status: 'missing-input' }), null, undefined, name),
    ).toEqual({ label: 'Missing input', reason: 'needs Mixed scrap', tone: 'alert' });
    expect(
      machineStatusLine(entity('extractor', { status: 'depleted' }), null, undefined, name).reason,
    ).toBe('deposit empty');
    expect(
      machineStatusLine(entity('water-pump', { status: 'blocked' }), null, undefined, name).reason,
    ).toBe('water buffers full');
  });

  it('reports water moving through a building that only carries it', () => {
    const line = (kind: MachineKind, flow?: { in: number; out: number }) =>
      machineStatusLine(entity(kind), null, undefined, name, flow).label;

    expect(line('water-tank', { in: 0, out: 0.2 })).toBe('Flowing');
    expect(line('pipe', { in: 3, out: 3 })).toBe('Flowing');
    expect(line('pipe', { in: 0, out: 0 })).toBe('Idle');
    expect(line('pipe')).toBe('Idle');
    // Water filling a generator does not mean that it runs.
    expect(line('coal-generator', { in: 2, out: 0 })).toBe('Idle');
  });

  it('says what a canning station is waiting for', () => {
    const line = (status: MachineData['status'], item?: string) => {
      const input = { slots: [item ? { item, quantity: 1 } : null] };
      const station = entity('canning-station', { status, input });
      const { reason, tone } = machineStatusLine(station, null, undefined, name);
      return [reason, tone];
    };

    expect(line('idle')).toEqual(['no canisters', 'idle']);
    expect(line('idle', 'canister')).toEqual(['needs 100 L of clean water', 'idle']);
    expect(line('idle', 'water-canister')).toEqual(['its tank is full', 'idle']);
    expect(line('missing-input', 'canister')).toEqual(['needs clean water', 'alert']);
    expect(line('blocked')).toEqual(['output full', 'alert']);
  });

  it('says whether a nursery is waiting for planters or water', () => {
    const line = (status: MachineData['status'], item?: string) => {
      const input = { slots: [item ? { item, quantity: 1 } : null] };
      const nursery = entity('nursery', { status, input });
      const { reason, tone } = machineStatusLine(nursery, null, undefined, name);
      return [reason, tone];
    };

    expect(line('missing-input')).toEqual([`needs ${name('planter')}`, 'alert']);
    expect(line('missing-input', 'planter')).toEqual(['needs clean water', 'alert']);
    expect(line('idle', 'planter')).toEqual(['needs clean water', 'idle']);
    expect(line('blocked', 'planter')).toEqual(['output full', 'alert']);
  });

  it('says whether a pylon is connected to a power source', () => {
    const wired = machineNetwork([network('a', ['machine-1'])], 'machine-1');
    const pylon = entity('power-pylon');
    expect(machineStatusLine(pylon, wired, undefined, name).label).toBe('Connected');
    expect(machineStatusLine(pylon, null, undefined, name)).toEqual({
      label: 'Not connected',
      reason: 'no power source on this line',
      tone: 'idle',
    });
  });

  it('marks running, idle, disabled and storage states without alerting', () => {
    expect(
      machineStatusLine(entity('recycler', { status: 'working' }), null, undefined, name).tone,
    ).toBe('ok');
    for (const kind of [
      'basic-fabricator',
      'medium-fabricator',
      'advanced-fabricator',
      'coal-smelter',
      'smelter',
    ] as const)
      expect(machineStatusLine(entity(kind, { status: 'idle' }), null, undefined, name)).toEqual({
        label: 'Idle',
        reason: 'no recipe chosen',
        tone: 'idle',
      });
    expect(
      machineStatusLine(entity('recycler', { enabled: false }), null, undefined, name),
    ).toEqual({ label: 'Disabled', reason: 'switched off', tone: 'idle' });
    for (const kind of ['item-storage', 'depot-storage'] as const)
      expect(machineStatusLine(entity(kind), null, undefined, name).label).toBe(
        'Transfers enabled',
      );
  });
});
