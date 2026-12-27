import {
  extractionTime,
  isMachineKind,
  MACHINES,
  FACTORY_SETTINGS,
  RECYCLER_OUTCOMES,
} from '@content/factory';
import { configurableMachine, machineRunsRecipe } from '@content/first-factory';
import { canningJob } from '@content/canisters';
import { nurseryRecipe, type OpeningCatalogue } from '@content/opening';
import type { ContentDefinition, ItemStack, SimulationSnapshot } from '@contracts/simulation';
import { requireInvariant as check } from '@contracts/simulation';
import { isTransportKind } from '@content/transport';
import { MIN_DEPOSIT_FLOW, resourceGate } from '@content/resources';
import { sameData } from '@core/data-equality';
import { ConstructionIndex } from './construction';
import { checkConstructionSite } from './factory-placement';
import { cableReaches } from './power-connection';
import { isExtractor, POWER_TERMINAL_ID } from '@contracts/factory';
import { hasPowerTerminal } from '@content/machinery-spatial';

const record = (v: unknown, keys: readonly string[]): Record<string, unknown> => {
  check(
    !!v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null),
    'Invalid factory record',
  );
  check(
    Object.keys(v).every((k) => keys.includes(k)),
    'Unknown factory field',
  );
  return v as Record<string, unknown>;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

const sameStock = (left: readonly ItemStack[], right: readonly ItemStack[]) =>
  sameData(
    [...left].sort((a, b) => a.item.localeCompare(b.item)),
    [...right].sort((a, b) => a.item.localeCompare(b.item)),
  );

function stock(content: ContentDefinition, value: unknown, slots?: number): void {
  const items = slots === undefined ? value : record(value, ['slots'])['slots'];
  check(
    Array.isArray(items) && (slots === undefined ? items.length <= 8 : items.length === slots),
    'Invalid factory buffer',
  );
  for (const value of items) {
    if (value === null && slots !== undefined) continue;
    const s = record(value, ['item', 'quantity']);
    check(
      typeof s['item'] === 'string' &&
        Object.hasOwn(content.items, s['item']) &&
        Number.isSafeInteger(s['quantity']) &&
        Number(s['quantity']) > 0 &&
        (slots === undefined || Number(s['quantity']) <= content.items[s['item']].stackLimit),
      'Invalid factory stack',
    );
  }
}

/** Validate both structural captures and untrusted durable gameplay before rebuilding physics. */
export function assertFactorySnapshot(save: SimulationSnapshot, catalogue: OpeningCatalogue): void {
  const { content, recipes } = catalogue;
  const machines = save.entities.filter((e) => e.machine);
  const byId = new Map(machines.map((e) => [e.id, e]));
  const claimed = new Set<string>();
  const unlocked = Object.keys(save.resources.research).filter(
    (id) => save.resources.research[id].unlocked,
  );
  const construction = new ConstructionIndex(save.definition);
  const deposits = new Map(
    save.entities.flatMap((entity) =>
      entity.deposit ? [[entity.id, entity.deposit] as const] : [],
    ),
  );
  for (const entity of save.entities) {
    if (entity.building) {
      const site = checkConstructionSite(
        construction,
        entity.building,
        (id) => (deposits.get(id)?.quantity ?? 0) > 0 || id === entity.machine?.deposit,
      );
      check(
        site.valid && (site.deposit === undefined || site.deposit === entity.machine?.deposit),
        'Overlapping/invalid factory footprint or deposit binding',
      );
      construction.add(entity.building);
    }
    if (entity.building?.buildingId !== undefined && entity.building.buildingId !== 'test-building')
      check(
        isTransportKind(entity.building.buildingId)
          ? entity.transport && !entity.machine
          : entity.machine && !entity.transport,
        'Missing/invalid building component',
      );
    if (!entity.machine) continue;
    const kind = entity.building?.buildingId;
    check(entity.kind === 'building' && isMachineKind(kind), 'Invalid machine owner');
    check(Object.hasOwn(content.items, kind), 'Machine outside its content version');
    const building = entity.building!,
      machine = entity.machine;
    record(machine, [
      'enabled',
      'recipe',
      'deposit',
      'input',
      'output',
      'job',
      'random',
      'requested',
      'allocated',
      'status',
      'utility',
      'emissions',
    ]);
    check(
      typeof machine.enabled === 'boolean' &&
        (machine.recipe === null || typeof machine.recipe === 'string') &&
        (machine.deposit === null || typeof machine.deposit === 'string'),
      'Invalid machine configuration',
    );
    check(
      machine.emissions === undefined ||
        ((kind === 'coal-smelter' || kind === 'smelter') && finite(machine.emissions)),
      'Invalid machine emissions',
    );
    check(sameData(entity.transform?.position, building.position), 'Invalid machine geometry');
    stock(content, machine.input, MACHINES[kind].inputSlots);
    stock(content, machine.output, MACHINES[kind].outputSlots);
    check(
      finite(machine.requested) &&
        finite(machine.allocated) &&
        machine.requested <= MACHINES[kind].watts &&
        machine.allocated <= machine.requested + 1e-8 &&
        [
          'idle',
          'disabled',
          'missing-input',
          'no-power',
          'working',
          'blocked',
          'depleted',
          'needs-restoration',
          'restricted',
        ].includes(machine.status),
      'Invalid machine power/status',
    );
    const random = record(machine.random, ['state', 'sequence', 'cursor']);
    check(
      Number.isSafeInteger(random['state']) &&
        Number(random['state']) > 0 &&
        Number(random['state']) <= 0xffffffff &&
        Array.isArray(random['sequence']) &&
        [0, RECYCLER_OUTCOMES.length].includes(random['sequence'].length) &&
        new Set(random['sequence']).size === random['sequence'].length &&
        random['sequence'].every(
          (n) => Number.isInteger(n) && n >= 0 && n < RECYCLER_OUTCOMES.length,
        ) &&
        Number.isSafeInteger(random['cursor']) &&
        Number(random['cursor']) >= 0 &&
        Number(random['cursor']) <= random['sequence'].length,
      'Invalid recycler sequence',
    );
    if (isExtractor(kind)) {
      const deposit = machine.deposit && deposits.get(machine.deposit);
      check(deposit && !claimed.has(machine.deposit!), 'Invalid/exclusive extractor claim');
      claimed.add(machine.deposit!);
    } else check(machine.deposit === null, 'Unexpected deposit claim');
    const recipe = recipes.find((r) => r.id === machine.recipe);
    if (machine.recipe !== null)
      check(recipe && machineRunsRecipe(kind, recipe, unlocked), 'Invalid machine recipe');
    check(configurableMachine(kind) || machine.recipe === null, 'Unexpected machine recipe');
    check(
      machine.job === null || (!!machine.job && typeof machine.job === 'object'),
      'Missing factory job state',
    );
    if (!machine.job) continue;
    const job = machine.job;
    record(job, ['recipe', 'remaining', 'inputs', 'outputs', 'outputCommitted', 'flow']);
    check(
      job.flow === undefined ||
        (isExtractor(kind) &&
          finite(job.flow) &&
          job.flow >= MIN_DEPOSIT_FLOW &&
          job.flow < 1 &&
          resourceGate(deposits.get(machine.deposit!)!.kind) !== null),
      'Invalid extraction flow',
    );
    stock(content, job.inputs);
    stock(content, job.outputs);
    check(finite(job.remaining), 'Invalid machine work');
    check(
      typeof job.outputCommitted === 'boolean' &&
        job.outputCommitted === (!isExtractor(kind) && job.remaining === 0),
      'Invalid pending-output history marker',
    );
    if (kind === 'recycler') {
      check(
        job.recipe === 'recycle-scrap' &&
          job.remaining <= FACTORY_SETTINGS.recyclerSeconds &&
          sameStock(job.inputs, [{ item: 'scrap', quantity: FACTORY_SETTINGS.recyclerInput }]) &&
          machine.random.cursor > 0 &&
          sameStock(
            job.outputs,
            RECYCLER_OUTCOMES[machine.random.sequence[machine.random.cursor - 1]],
          ),
        'Invalid recycler job',
      );
    } else if (isExtractor(kind)) {
      check(
        job.recipe === 'extract-scrap' &&
          job.remaining <= extractionTime(kind, deposits.get(machine.deposit!)!.kind) &&
          job.inputs.length === 0 &&
          job.outputs.length === 1 &&
          job.outputs[0].item === deposits.get(machine.deposit!)!.kind &&
          job.outputs[0].quantity <= FACTORY_SETTINGS.extractionQuantity,
        'Invalid extraction job',
      );
    } else if (kind === 'canning-station') {
      const canning = canningJob(job.recipe);
      check(
        canning &&
          job.remaining <= canning.seconds &&
          sameStock(job.inputs, canning.inputs) &&
          sameStock(job.outputs, canning.outputs),
        'Invalid canning job',
      );
    } else {
      const work =
        kind === 'nursery' ? nurseryRecipe(catalogue) : configurableMachine(kind) && recipe;
      check(
        work &&
          job.recipe === work.id &&
          job.remaining <= work.seconds &&
          sameStock(job.inputs, work.inputs) &&
          sameStock(job.outputs, work.outputs),
        'Invalid fabrication job',
      );
    }
  }
  if (!save.resources.factory) {
    check(!machines.length, 'Missing factory resources');
    return;
  }
  record(save.resources.factory, ['connections', 'transport']);
  const edges = save.resources.factory.connections;
  check(Array.isArray(edges), 'Invalid power graph');
  const ids = new Set(save.entities.map((e) => e.id)),
    pairs = new Set<string>();
  for (const edge of edges) {
    record(edge, ['id', 'from', 'fromPort', 'to', 'toPort']);
    check(
      typeof edge.id === 'string' &&
        edge.id.length > 0 &&
        edge.id.length <= 256 &&
        !ids.has(edge.id),
      'Invalid connection ID',
    );
    ids.add(edge.id);
    const a = byId.get(edge.from),
      b = byId.get(edge.to);
    const pair = JSON.stringify([edge.from, edge.to].sort());
    check(
      a &&
        b &&
        a !== b &&
        !pairs.has(pair) &&
        hasPowerTerminal(a.building!.buildingId) &&
        hasPowerTerminal(b.building!.buildingId) &&
        edge.fromPort === POWER_TERMINAL_ID &&
        edge.toPort === POWER_TERMINAL_ID,
      'Invalid/duplicate power endpoints',
    );
    pairs.add(pair);
    check(cableReaches(a.building!, b.building!), 'Power connection exceeds reach');
  }
}

export function assertFactoryResearch(
  save: SimulationSnapshot,
  { blueprints }: OpeningCatalogue,
): void {
  for (const e of save.entities.filter((e) => e.machine || e.transport)) {
    const blueprint = blueprints.find((b) => b.id === e.building!.buildingId)!;
    check(save.resources.research[blueprint.technology]?.unlocked, 'Unresearched saved equipment');
  }
  if (save.resources.factory?.connections.length)
    check(save.resources.research['electrical-engineering']?.unlocked, 'Unresearched saved wiring');
}
