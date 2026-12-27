import type { SimulationSnapshot } from '@contracts/simulation';
import { requireInvariant as check } from '@contracts/simulation';
import type { Garden, WaterBatch } from '@contracts/environment';
import type { WorldDefinition } from '@contracts/world';
import {
  ENVIRONMENT_SETTINGS as settings,
  energyRules,
  GREENHOUSES,
  isGreenhouse,
  isUtilityKind,
  isPipe,
  worksInJobs,
} from '@content/environment';
import { CANNING_SETTINGS, WATER_CANISTER } from '@content/canisters';
import { openingCatalogue } from '@content/opening';
import { lakeSources, waterCapacity, waterVolume } from './water';
import { FLUID_PORT_HEIGHT, fluidPorts } from '@content/environment';
import { facingPorts, isMaterialPort, MATERIAL_PORTS } from '@content/transport';
import { landscapeShoreline, shorelineCell } from './construction';
import { automaticFluidRoutes, fluidRouteKey } from './fluid-topology';
import {
  ENVIRONMENT_CHUNK_SAMPLES,
  ENVIRONMENT_SAMPLE_METRES,
  UNIFORM_LAND_SLOT,
  environmentAddress,
  environmentAreas,
  environmentCellFromAddress,
} from '@core/environment-grid';

/** Leave out `keys` for a lookup table keyed by ID or map address. */
const record = (value: unknown, keys?: readonly string[]): void => {
  check(
    !!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (!keys || Object.keys(value).every((k) => keys.includes(k))),
    'Invalid environmental record',
  );
};

const finite = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;

const integer = (n: unknown, max = Number.MAX_SAFE_INTEGER): boolean =>
  finite(n, max) && Number.isSafeInteger(n);

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-5;

function assertGardens(gardens: readonly Garden[] | undefined, { grid }: WorldDefinition): void {
  if (gardens === undefined) return;
  check(Array.isArray(gardens), 'Invalid gardens');

  const inside = (at: number, from: number, cells: number) =>
    Number.isFinite(at) && at >= from && at <= from + cells * grid.metresPerCell;

  for (const garden of gardens) {
    record(garden, ['id', 'x', 'z', 'radius']);
    check(
      typeof garden.id === 'string' &&
        inside(garden.x, grid.origin.x, grid.columns) &&
        inside(garden.z, grid.origin.z, grid.rows) &&
        finite(garden.radius, 256) &&
        garden.radius > 0,
      'Invalid garden',
    );
  }
  check(new Set(gardens.map(({ id }) => id)).size === gardens.length, 'Duplicate garden ID');
}

/** Filled canisters in bags, buildings, vehicles and on belts. One in a job has its water apart. */
function filledCanisters({ entities }: SimulationSnapshot): number {
  let count = 0;
  for (const { inventory, machine, vehicle, transport } of entities) {
    for (const bag of [inventory, machine?.input, machine?.output, vehicle?.cargo])
      for (const slot of bag?.slots ?? [])
        if (slot?.item === WATER_CANISTER) count += slot.quantity;
    for (const unit of transport?.units ?? []) if (unit.item === WATER_CANISTER) count++;
  }
  return count;
}

/** Environmental ownership and source conservation are checked before native-world reconstruction. */
export function assertEnvironmentSnapshot(save: SimulationSnapshot): void {
  const rules = energyRules(openingCatalogue(save.contentVersion));
  const state = save.resources.environment;
  if (!state) {
    check(save.version < 4, 'Missing environmental saved state');
    check(!save.entities.some((e) => e.machine?.utility), 'Missing environment');
    return;
  }
  record(state, [
    'health',
    'sources',
    'weather',
    'connections',
    'automaticConnections',
    'nextUpdate',
    'completed',
    'completedTick',
    'landscapeHealth',
    'returnedWork',
    'detachedWork',
    'epoch',
    'nextRecovery',
    'suppressedLand',
    'gardens',
    'canned',
  ]);
  check(
    state.automaticConnections === undefined || state.automaticConnections === true,
    'Invalid fluid connection mode',
  );
  check(
    Array.isArray(state.health) &&
      state.health.length === save.definition.terrain.length &&
      state.health.every((h) => finite(h, 100)),
    'Invalid cell health',
  );
  if (save.definition.landscape) {
    const { landscapeHealth, returnedWork, detachedWork } = state;
    check(
      landscapeHealth && returnedWork && Array.isArray(detachedWork),
      'Missing landscape restoration state',
    );
    record(landscapeHealth);
    record(
      returnedWork,
      save.definition.landscape.water.map((source) => source.id),
    );
    for (const work of Object.values(returnedWork))
      check(finite(work), 'Invalid returned restoration work');
    for (const [chunk, samples] of Object.entries(landscapeHealth)) {
      check(/^\d+,\d+$/.test(chunk), 'Invalid environmental chunk');
      record(samples);
      for (const [slot, health] of Object.entries(samples)) {
        if (slot === UNIFORM_LAND_SLOT) {
          check(
            Object.keys(samples).length === 1 && health === 100,
            'Invalid uniform environmental chunk',
          );
          for (let index = 0; index < ENVIRONMENT_CHUNK_SAMPLES; index++) {
            const { cell } = environmentCellFromAddress(chunk, String(index));
            check(
              environmentAreas(save.definition, cell).get(undefined) ===
                ENVIRONMENT_SAMPLE_METRES ** 2,
              'Uniform chunk must own full land samples',
            );
          }
          continue;
        }
        const { cell, source } = environmentCellFromAddress(chunk, slot);
        const address = environmentAddress(cell, source);
        check(
          address.chunk === chunk &&
            address.slot === slot &&
            environmentAreas(save.definition, cell).has(source) &&
            finite(health, 100) &&
            health > 0,
          'Invalid environmental sample',
        );
      }
    }
    if (state.nextRecovery !== undefined || state.suppressedLand !== undefined) {
      check(
        integer(state.nextRecovery!, save.resources.tick + settings.recoveryTicks) &&
          state.nextRecovery! >= state.nextUpdate &&
          (state.nextRecovery! - state.nextUpdate) % settings.cadenceTicks === 0 &&
          !!state.suppressedLand &&
          typeof state.suppressedLand === 'object' &&
          !Array.isArray(state.suppressedLand),
        'Invalid natural recovery window',
      );
      for (const [key, hit] of Object.entries(state.suppressedLand)) {
        const [chunk, slot] = key.split(':');
        check(hit === true && /^\d+,\d+:\d+$/.test(key), 'Invalid suppressed land address');
        const { cell } = environmentCellFromAddress(chunk, slot);
        const address = environmentAddress(cell);
        check(
          address.chunk === chunk &&
            address.slot === slot &&
            environmentAreas(save.definition, cell).has(undefined),
          'Invalid suppressed land sample',
        );
      }
    }
    assertGardens(state.gardens, save.definition);
    const epoch = state.epoch;
    if (epoch) {
      record(epoch, ['work', 'returns', 'visits', 'recovery']);
      check(
        epoch.recovery === undefined ||
          (epoch.recovery === true &&
            state.nextRecovery ===
              state.nextUpdate - settings.cadenceTicks + settings.recoveryTicks),
        'Invalid recovery epoch',
      );
      check(
        integer(epoch.visits, 10_000_000) && Array.isArray(epoch.work),
        'Invalid restoration epoch',
      );
      record(
        epoch.returns,
        save.definition.landscape.water.map((source) => source.id),
      );
      for (const work of Object.values(epoch.returns))
        check(finite(work), 'Invalid frozen water restoration work');
    }
    for (const work of [...detachedWork, ...(epoch?.work ?? [])]) {
      record(work, ['id', 'kind', 'position', 'positive', 'negative']);
      record(work.position, ['x', 'y', 'z']);
      check(
        typeof work.id === 'string' &&
          (isUtilityKind(work.kind) ||
            ((work.kind === 'coal-smelter' || work.kind === 'smelter') && work.positive === 0)) &&
          finite(work.positive) &&
          finite(work.negative) &&
          [work.position.x, work.position.y, work.position.z].every(Number.isFinite),
        'Invalid detached environmental work',
      );
    }
  } else
    check(
      state.landscapeHealth === undefined &&
        state.nextRecovery === undefined &&
        state.suppressedLand === undefined &&
        state.gardens === undefined &&
        state.returnedWork === undefined &&
        state.detachedWork === undefined &&
        state.epoch === undefined,
      'Unexpected landscape restoration state',
    );
  check(
    integer(state.nextUpdate) &&
      state.nextUpdate > save.resources.tick &&
      state.nextUpdate <= save.resources.tick + settings.cadenceTicks,
    'Invalid environment cadence',
  );
  check(
    typeof state.completed === 'boolean' &&
      (state.completed
        ? integer(state.completedTick, save.resources.tick)
        : state.completedTick === null),
    'Invalid restoration checkpoint',
  );
  const weather = state.weather;
  record(weather, ['random', 'kind', 'endTick', 'nextKind', 'nextTick', 'nextDuration']);
  check(
    integer(weather.random, 0xffffffff) &&
      weather.random > 0 &&
      ['clear', 'rain', 'dunkelflaute'].includes(weather.kind) &&
      ['rain', 'dunkelflaute'].includes(weather.nextKind) &&
      integer(weather.endTick) &&
      integer(weather.nextTick) &&
      integer(weather.nextDuration) &&
      weather.nextDuration >= 900 &&
      weather.nextDuration <= 1500,
    'Invalid weather state',
  );
  if (weather.kind === 'clear')
    check(
      weather.nextTick >= save.resources.tick && weather.nextTick <= save.resources.tick + 6000,
      'Invalid weather forecast',
    );
  else
    check(
      weather.endTick > save.resources.tick - 1 &&
        weather.endTick === weather.nextTick + weather.nextDuration &&
        weather.kind === weather.nextKind,
      'Invalid weather event',
    );
  const expected = lakeSources(save.definition);
  check(
    Array.isArray(state.sources) && state.sources.length === expected.length,
    'Invalid water sources',
  );
  const outstanding = new Map<string, number>();
  for (let i = 0; i < expected.length; i++) {
    const source = state.sources[i],
      original = expected[i];
    record(source, [
      'id',
      'cells',
      'volume',
      'extracted',
      'consumed',
      'returned',
      'refilled',
      'transferredIn',
      'transferredOut',
    ]);
    check(
      source.id === original.id &&
        JSON.stringify(source.cells) === JSON.stringify(original.cells) &&
        [
          source.volume,
          source.extracted,
          source.consumed,
          source.returned,
          source.refilled,
          source.transferredIn,
          source.transferredOut,
        ].every((n) => finite(n)),
      'Invalid lake state',
    );
    const held = source.extracted - source.consumed - source.returned;
    check(
      held >= -1e-5 &&
        source.volume + held <= original.volume + 1e-5 &&
        close(
          source.volume,
          original.volume -
            source.extracted +
            source.returned +
            source.refilled +
            source.transferredIn -
            source.transferredOut,
        ),
      'Invalid lake conservation',
    );
    outstanding.set(source.id, 0);
  }

  /** Count water that something holds against the lake it came from. */
  const own = (batches: readonly WaterBatch[]) => {
    check(Array.isArray(batches) && batches.length <= 8192, 'Invalid water buffer');
    for (const batch of batches) {
      record(batch, ['source', 'volume', 'quality']);
      check(
        outstanding.has(batch.source) &&
          finite(batch.volume) &&
          batch.volume > 0 &&
          finite(batch.quality, 100),
        'Invalid attributed water',
      );
      outstanding.set(batch.source, outstanding.get(batch.source)! + batch.volume);
    }
  };

  const canned = state.canned ?? [];
  own(canned);
  check(
    canned.every((batch) => batch.quality === 100) &&
      // Rounding can leave a trace of each filling behind, so this allows for many of them.
      Math.abs(waterVolume(canned) - filledCanisters(save) * CANNING_SETTINGS.litres) < 0.5,
    'Filled canisters do not match their water',
  );
  const utilities = save.entities.filter((e) => e.machine?.utility);
  check(
    close(
      state.sources.reduce((n, s) => n + s.transferredIn, 0),
      state.sources.reduce((n, s) => n + s.transferredOut, 0),
    ),
    'Invalid inter-lake transfers',
  );
  for (const entity of save.entities) {
    const kind = entity.building?.buildingId;
    if (!entity.machine) continue;
    check(isUtilityKind(kind) === !!entity.machine.utility, 'Invalid utility ownership');
    if (!entity.machine.utility) continue;
    const data = entity.machine.utility;
    record(data, [
      'water',
      'clean',
      'source',
      'overflow',
      'charge',
      'fuelEnergy',
      'phase',
      'transition',
      'hold',
      'positive',
      'negative',
      'generated',
    ]);
    check(
      data.source === null || state.sources.some((s) => s.id === data.source),
      'Invalid utility source',
    );
    if (kind === 'water-pump' || kind === 'water-return') {
      const building = entity.building!;
      const cell = save.definition.landscape ? null : shorelineCell(save.definition, building);
      const source = save.definition.landscape
        ? landscapeShoreline(save.definition, building)?.id
        : cell === null
          ? undefined
          : state.sources.find((s) => s.cells.includes(cell))?.id;
      check(source && (!data.source || source === data.source), 'Invalid shoreline installation');
    } else check(data.source === null, 'Unexpected source binding');
    check(
      data.overflow === null ||
        (kind === 'pipe-junction' && ['north', 'east', 'south', 'west'].includes(data.overflow)),
      'Invalid overflow direction',
    );
    check(
      finite(data.charge, kind === 'battery' ? settings.batteryJoules : 0) &&
        finite(data.fuelEnergy, kind === 'coal-generator' ? rules.coalJoules : 0),
      'Invalid stored energy/fuel',
    );
    check(
      ['off', 'starting', 'running', 'stopping'].includes(data.phase) &&
        finite(data.transition, settings.coalStartSeconds) &&
        finite(data.hold, settings.coalHoldSeconds) &&
        finite(data.generated, settings.coalWatts) &&
        finite(
          data.positive,
          isGreenhouse(kind) ? GREENHOUSES[kind].influence : settings.scrubberInfluence,
        ) &&
        finite(data.negative, settings.coalWatts * rules.coalPollutionPerJoule * 2),
      'Invalid utility work/transition',
    );
    if (kind !== 'coal-generator')
      check(
        data.phase === 'off' &&
          data.transition === 0 &&
          data.hold === 0 &&
          data.generated === 0 &&
          data.negative === 0,
        'Unexpected generator state',
      );
    if (kind === 'coal-generator')
      check(
        data.phase === 'starting'
          ? data.transition > 0 && data.transition <= settings.coalStartSeconds
          : data.phase === 'stopping'
            ? data.transition > 0 && data.transition <= settings.coalStopSeconds
            : data.transition === 0,
        'Invalid coal ramp',
      );
    if (!isGreenhouse(kind) && kind !== 'air-scrubber')
      check(data.positive === 0, 'Unexpected restoration work');
    own(data.water);
    own(data.clean);
    if (kind === 'canning-station')
      check(
        close(waterVolume(data.clean), entity.machine.job ? CANNING_SETTINGS.litres : 0),
        'Invalid canister water',
      );
    // How much depends on the balance the save was made with, so only its presence is checked.
    if (kind === 'nursery')
      check(waterVolume(data.clean) > 0 === !!entity.machine.job, 'Invalid nursery water');
    check(
      (kind === 'water-treatment' || worksInJobs(kind) || !data.clean.length) &&
        data.clean.every((b) => b.quality === 100),
      'Invalid treated output',
    );
    check(
      waterVolume(data.water) + waterVolume(data.clean) <=
        waterCapacity(entity as import('./opening-context').SimulationEntity) + 1e-6,
      'Overfull water buffer',
    );
    if (isPipe(kind)) check(!entity.building!.collision, 'Pipe must remain walkable');
  }
  for (const source of state.sources)
    check(
      close(source.extracted - source.consumed - source.returned, outstanding.get(source.id) ?? 0),
      'Unowned or duplicated source water',
    );
  check(
    Array.isArray(state.connections) && state.connections.length <= utilities.length * 4,
    'Invalid fluid graph',
  );
  const ids = new Set([
      ...save.entities.map((e) => e.id),
      ...(save.resources.factory?.connections ?? []).map((e) => e.id),
      ...(save.resources.factory?.transport?.connections ?? []).map((e) => e.id),
    ]),
    outputs = new Set<string>(),
    inputs = new Set<string>(),
    pairs = new Set<string>();
  const allowed = new Set(
    state.automaticConnections
      ? automaticFluidRoutes(utilities.map((e) => e.building!)).map(fluidRouteKey)
      : [],
  );
  if (state.automaticConnections)
    check(
      utilities.every(
        ({ building }) => building?.buildingId !== 'pipe' || building.pipeTurn !== undefined,
      ),
      'Missing automatic pipe shape',
    );

  const utilitiesById = new Map(utilities.map((e) => [e.id, e]));

  const legacyPorts = (building: NonNullable<(typeof utilities)[number]['building']>) =>
    building.buildingId === 'pipe' && building.pipeTurn === undefined
      ? { input: MATERIAL_PORTS, output: MATERIAL_PORTS }
      : fluidPorts(building.buildingId, building.pipeTurn);

  for (const edge of state.connections) {
    record(edge, ['id', 'from', 'to', 'input', 'output', 'bidirectional']);
    const a = utilitiesById.get(edge.from),
      b = utilitiesById.get(edge.to);
    check(
      typeof edge.id === 'string' &&
        edge.id.length > 0 &&
        edge.id.length <= 256 &&
        !ids.has(edge.id) &&
        a &&
        b &&
        isMaterialPort(edge.output) &&
        isMaterialPort(edge.input) &&
        (edge.bidirectional === undefined || edge.bidirectional === true),
      'Invalid fluid endpoints',
    );
    ids.add(edge.id);
    if (state.automaticConnections) {
      check(allowed.delete(fluidRouteKey(edge)), 'Invalid automatic fluid ports');
      continue;
    }
    const output = JSON.stringify([edge.from, edge.output]),
      input = JSON.stringify([edge.to, edge.input]),
      pair = JSON.stringify([edge.from, edge.to].sort());
    check(
      edge.bidirectional === undefined &&
        !outputs.has(output) &&
        !inputs.has(input) &&
        !pairs.has(pair) &&
        legacyPorts(a.building!).output.includes(edge.output) &&
        legacyPorts(b.building!).input.includes(edge.input) &&
        facingPorts(a.building!, edge.output, b.building!, edge.input, FLUID_PORT_HEIGHT),
      'Invalid fluid ports',
    );
    outputs.add(output);
    inputs.add(input);
    pairs.add(pair);
  }
}
