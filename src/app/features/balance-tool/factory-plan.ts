import { TRANSPORT_SETTINGS } from '@content/transport';
import { FACTORY_SETTINGS } from '@content/factory';
import type { OpeningTechnology } from '@content/opening';
import { isResourceId } from '@content/resources';
import { isExtractor } from '@contracts/factory';
import { itemName, researchCycles, scrapValue, type BalanceRules } from './balance-rules';
import { buildsEquipment, machineWork, perMinute, type MachineWork } from './machine-work';

/** Where a factory gets its plates. Wire always comes from recycled scrap. */
export type PlateSource = 'recycler' | 'coal-smelter' | 'smelter';

export type PlanBasis = 'laboratories' | 'extractors' | 'per-minute';

export interface PlanRequest {
  /** A technology paid in kits, or an item to make. */
  readonly goal: string;
  readonly basis: PlanBasis;
  readonly amount: number;
  readonly plates: PlateSource;
  /** Whether scrap that comes out of a recycler goes back in. */
  readonly returnScrap: boolean;
}

export interface PlanRow {
  readonly work: MachineWork;
  /** How many machines the work needs, before rounding up. */
  readonly exact: number;
  readonly count: number;
  /** Items a minute for the whole row, at the pace the plan needs. */
  readonly inputs: readonly PlanFlow[];
  readonly outputs: readonly PlanFlow[];
}

export interface PlanFlow {
  readonly item: string;
  readonly perMinute: number;
}

export interface FactoryPlan {
  readonly rows: readonly PlanRow[];
  /** Research cycles, or items of the goal, each minute. */
  readonly goalPerMinute: number;
  /** Made but not used. Without somewhere to go, these stop the machine that makes them. */
  readonly surplus: readonly PlanFlow[];
  readonly peakWatts: number;
  readonly averageWatts: number;
  /** What it costs to build every machine, in scrap. */
  readonly buildScrap: number;
}

export const BELT_PER_MINUTE = (20 / TRANSPORT_SETTINGS.intervalTicks) * 60;

/** A turbine's output over time. The gusts average half of the variable part. */
export const AVERAGE_WIND_WATTS =
  FACTORY_SETTINGS.windFloorWatts + FACTORY_SETTINGS.windVariableWatts / 2;

const AMOUNT_ERROR = 1e-9;

export const kitTechnologies = ({ catalogue }: BalanceRules): readonly OpeningTechnology[] =>
  catalogue.technologies.filter(({ costs }) => costs.every(({ item }) => item.endsWith('-kit')));

/** Items worth planning a factory for: everything a machine makes that is not raw. */
export function plannableItems(rules: BalanceRules): readonly string[] {
  return [
    ...new Set(
      machineWork(rules)
        .filter((work) => !isExtractor(work.machine))
        .flatMap(({ outputs }) => outputs.map(({ item }) => item)),
    ),
  ].filter((item) => item !== 'scrap');
}

/** Machines needed for one unit of the goal a minute. Everything scales in proportion. */
function planUnit(
  rules: BalanceRules,
  request: PlanRequest,
  work: readonly MachineWork[],
): { counts: Map<string, number>; surplus: Map<string, number> } {
  const counts = new Map<string, number>();
  const recycled = new Map<string, number>();
  const raw = new Map<string, number>();

  const add = (to: Map<string, number>, key: string, amount: number): void => {
    to.set(key, (to.get(key) ?? 0) + amount);
  };

  const smelters = work.filter(
    ({ machine }) => machine === 'coal-smelter' || machine === 'smelter',
  );

  const smelterFor = (item: string) => {
    const makes = smelters.filter(({ outputs }) => outputs.some((output) => output.item === item));
    return makes.find(({ machine }) => machine === request.plates) ?? makes[0];
  };

  const run = (entry: MachineWork, machines: number) => {
    add(counts, entry.id, machines);
    for (const input of entry.inputs) need(input.item, machines * perMinute(entry, input));
  };

  function need(item: string, amount: number): void {
    if (isResourceId(item)) return add(raw, item, amount);
    if (item === 'plate' || item === 'wire') return add(recycled, item, amount);
    const maker =
      smelterFor(item) ??
      work.find(
        ({ recipe, outputs }) => recipe !== undefined && outputs.some((o) => o.item === item),
      );
    if (!maker) throw new Error(`No machine makes ${itemName(item)}.`);
    const output = maker.outputs.find((entry) => entry.item === item)!;
    run(maker, amount / perMinute(maker, output));
  }

  const technology = rules.catalogue.technologies.find(({ id }) => id === request.goal);
  if (technology) {
    const { cycles, secondsPerCycle } = researchCycles(technology);
    add(counts, 'laboratory', secondsPerCycle / rules.numbers.laboratoryRate / 60);
    for (const { item, quantity } of technology.costs) need(item, quantity / cycles);
  } else need(request.goal, 1);

  // Plates and wire are settled last, because one recycler batch makes both.
  const recycler = work.find(({ id }) => id === 'recycler')!;

  const rate = (item: string) => {
    const output = recycler.outputs.find((entry) => entry.item === item);
    return output ? perMinute(recycler, output) : 0;
  };

  const plates = recycled.get('plate') ?? 0;
  const wire = recycled.get('wire') ?? 0;

  const recyclersFor = (item: string, amount: number) => {
    if (!amount) return 0;
    if (!rate(item)) throw new Error(`Recyclers never make ${itemName(item)}.`);
    return amount / rate(item);
  };

  const recyclers = Math.max(
    recyclersFor('wire', wire),
    request.plates === 'recycler' ? recyclersFor('plate', plates) : 0,
  );
  const surplus = new Map<string, number>([
    ['plate', Math.max(0, recyclers * rate('plate') - plates)],
    ['wire', recyclers * rate('wire') - wire],
  ]);
  if (recyclers) {
    counts.set('recycler', recyclers);
    const returned = recyclers * rate('scrap');
    add(raw, 'scrap', recyclers * perMinute(recycler, recycler.inputs[0]));
    if (request.returnScrap) add(raw, 'scrap', -returned);
    else surplus.set('scrap', returned);
  }
  const smelted = plates - recyclers * rate('plate');
  if (request.plates !== 'recycler' && smelted > AMOUNT_ERROR) {
    const smelter = smelterFor('plate');
    run(smelter, smelted / perMinute(smelter, smelter.outputs[0]));
  }
  for (const [item, amount] of raw) {
    const extractor = work.find(({ id }) => id === `extractor:${item}`)!;
    counts.set(extractor.id, amount / perMinute(extractor, extractor.outputs[0]));
  }
  return { counts, surplus };
}

/** Work out the machines a goal needs. Throws, in words, when the request cannot be met. */
export function planFactory(rules: BalanceRules, request: PlanRequest): FactoryPlan {
  const all = machineWork(rules).filter((entry) => !buildsEquipment(entry));
  const technology = rules.catalogue.technologies.find(({ id }) => id === request.goal);
  // A building has its own assembly recipe, which the parts list leaves out.
  const work = [
    ...all,
    ...machineWork(rules).filter(
      (entry) => buildsEquipment(entry) && entry.outputs[0].item === request.goal,
    ),
  ];
  const { counts, surplus } = planUnit(rules, request, work);

  const basis =
    request.basis === 'laboratories'
      ? counts.get('laboratory')
      : request.basis === 'extractors'
        ? counts.get('extractor:scrap')
        : 1;
  if (!basis)
    throw new Error(
      request.basis === 'laboratories'
        ? 'Choose research to plan by laboratories.'
        : 'This factory uses no scrap, so it cannot be planned by scrap extractors.',
    );
  const scale = request.amount / basis;

  if (technology) {
    const { cycles } = researchCycles(technology);
    work.push({
      id: 'laboratory',
      machine: 'laboratory',
      name: technology.name,
      seconds: researchCycles(technology).secondsPerCycle / rules.numbers.laboratoryRate,
      watts: rules.machines.laboratory.watts,
      inputs: technology.costs.map(({ item, quantity }) => ({ item, quantity: quantity / cycles })),
      outputs: [],
    });
  }
  const rows = work.flatMap((entry): PlanRow[] => {
    const exact = (counts.get(entry.id) ?? 0) * scale;
    if (exact < AMOUNT_ERROR) return [];

    const flow = ({ item, quantity }: { item: string; quantity: number }) => ({
      item,
      perMinute: exact * perMinute(entry, { item, quantity }),
    });

    return [
      {
        work: entry,
        exact,
        count: Math.ceil(exact - 1e-6),
        inputs: entry.inputs.map(flow),
        outputs: entry.outputs.map(flow),
      },
    ];
  });

  const total = (value: (row: PlanRow) => number) => rows.reduce((sum, row) => sum + value(row), 0);

  return {
    rows,
    goalPerMinute: scale,
    surplus: [...surplus].flatMap(([item, amount]) =>
      amount * scale > 1e-6 ? [{ item, perMinute: amount * scale }] : [],
    ),
    peakWatts: total(({ count, work: { watts } }) => count * watts),
    averageWatts: total(({ exact, work: { watts } }) => exact * watts),
    buildScrap: scrapValue(
      rules,
      rows.map(({ work: { machine }, count }) => ({ item: machine, quantity: count })),
    ),
  };
}
