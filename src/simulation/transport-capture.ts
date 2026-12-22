import {
  isConveyorTurn,
  isMaterialPort,
  isTransportKind,
  MATERIAL_PORTS,
  matchesTransportFilter,
  SORTER_OUTPUTS,
  TRANSPORT_SETTINGS,
  transportCapacity,
  transportTravelTicks,
  uniqueTransportFilters,
} from '@content/transport';
import {
  requireInvariant as check,
  type ContentDefinition,
  type SimulationSnapshot,
} from '@contracts/simulation';
import { ANY_TRANSPORT_FILTER } from '@contracts/transport';
import { automaticMaterialRoutes, materialRouteKey } from './transport-topology';
import { sameData } from '@core/data-equality';

/** Leave out `keys` for a lookup table keyed by ID. */
function record(value: unknown, keys?: readonly string[]): void {
  check(
    !!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)),
    'Invalid transport record',
  );
  check(!keys || Object.keys(value).every((k) => keys.includes(k)), 'Unknown transport field');
}

const integer = (v: unknown, max: number) =>
  Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= max;

/** Validate complete topology before physics/candidate replacement; never repair corrupt stock. */
export function assertTransportSnapshot(
  save: SimulationSnapshot,
  content: ContentDefinition,
): void {
  const item = (value: unknown) => typeof value === 'string' && Object.hasOwn(content.items, value);

  const segments = save.entities.filter((e) => e.transport);
  for (const e of segments) {
    const b = e.building,
      t = e.transport!;
    check(
      e.kind === 'building' && b && isTransportKind(b.buildingId) && !e.machine,
      'Invalid transport owner',
    );
    check(
      b.footprint.width === 1 &&
        b.footprint.depth === 1 &&
        sameData(e.transform?.position, b.position),
      'Invalid transport geometry',
    );
    record(t, ['turn', 'filters', 'units', 'status', 'lastAnyLane']);
    check(
      isConveyorTurn(t.turn) &&
        ((b.buildingId !== 'sorter' && b.rise === undefined) || t.turn === 'straight'),
      'Invalid conveyor direction',
    );
    check(
      Array.isArray(t.filters) &&
        (t.filters.length === 2 || t.filters.length === 3) &&
        t.filters.every((f) => f === null || f === ANY_TRANSPORT_FILTER || item(f)) &&
        uniqueTransportFilters(t.filters),
      'Invalid sorter filters',
    );
    check(b.buildingId !== 'conveyor' || t.filters.every((f) => f === null), 'Filters on conveyor');
    check(
      t.lastAnyLane === undefined ||
        (b.buildingId === 'sorter' && integer(t.lastAnyLane, SORTER_OUTPUTS.length - 1)),
      'Invalid sorter Any lane cursor',
    );
    check(
      ['idle', 'moving', 'blocked', 'disconnected', 'incompatible'].includes(t.status),
      'Invalid transport status',
    );
    check(
      Array.isArray(t.units) &&
        t.units.length <= transportCapacity(b.buildingId) * (b.buildingId === 'sorter' ? 3 : 1),
      'Invalid transit capacity',
    );
    const counts = [0, 0, 0];
    for (const u of t.units) {
      record(u, ['item', 'progress', 'lane', 'entry']);
      check(
        item(u.item) &&
          integer(u.progress, transportTravelTicks(t.turn, save.resources.stepSeconds, b.rise)) &&
          integer(u.lane, b.buildingId === 'sorter' ? 2 : 0),
        'Invalid transit unit',
      );
      check(
        u.entry === undefined || (b.buildingId === 'conveyor' && MATERIAL_PORTS.includes(u.entry)),
        'Invalid transit entry side',
      );
      if (b.buildingId === 'sorter') {
        check(
          matchesTransportFilter(t.filters[u.lane], u.item) ||
            (t.filters.length === 2 && u.lane === 2 && !t.filters.includes(u.item)),
          'Misrouted held material',
        );
      }
      check(++counts[u.lane] <= transportCapacity(b.buildingId), 'Overfull transport lane');
    }
  }
  const state = save.resources.factory?.transport;
  if (!state) {
    check(!segments.length, 'Missing transport resources');
    return;
  }
  record(state, ['connections', 'cursors']);
  check(
    Array.isArray(state.connections) && state.connections.length <= save.entities.length * 4,
    'Invalid material graph',
  );
  record(state.cursors);
  const ids = new Set([
    ...save.entities.map((e) => e.id),
    ...(save.resources.factory?.connections.map((c) => c.id) ?? []),
  ]);
  const aligned = new Set(automaticMaterialRoutes(save.entities).map(materialRouteKey));
  const inputs = new Set<string>(),
    outputs = new Set<string>();
  const destinations = new Map<string, string>();
  for (const c of state.connections) {
    record(c, ['id', 'from', 'output', 'to', 'input', 'cooldown', 'lastItem']);
    check(
      typeof c.id === 'string' && c.id.length > 0 && c.id.length <= 256 && !ids.has(c.id),
      'Invalid material edge ID',
    );
    ids.add(c.id);
    const input = JSON.stringify([c.to, c.input]),
      output = JSON.stringify([c.from, c.output]);
    check(
      isMaterialPort(c.output) &&
        isMaterialPort(c.input) &&
        !outputs.has(output) &&
        !inputs.has(input) &&
        aligned.has(materialRouteKey(c)),
      'Invalid material endpoints',
    );
    check(
      integer(c.cooldown, TRANSPORT_SETTINGS.intervalTicks) &&
        (c.lastItem === null || item(c.lastItem)),
      'Invalid material service state',
    );
    inputs.add(input);
    outputs.add(output);
    destinations.set(c.id, c.to);
  }
  for (const [target, id] of Object.entries(state.cursors))
    check(destinations.get(id) === target, 'Invalid material arbitration cursor');
}
