import assert from 'node:assert/strict';
import { test } from 'vitest';
import { factoryFixture } from '../../../../tests/support/factory-fixture';
import { worldFixture } from '../../../../tests/support/world-fixture';
import type { MachineKind } from '../../../contracts/factory';
import { FactorySystem } from '../../../simulation/factory';
import { emptyInventory, transact } from '../../../simulation/domain/inventory';
import { perMinute } from '../../../content/machine-rates';
import { REGIONAL_OPENING } from '../../../content/opening';
import {
  balanceChanges,
  balanceProblems,
  balanceRules,
  compactTuning,
  STARTING_RULES,
} from './balance-rules';
import { planFactory, type PlanRequest } from './factory-plan';
import { machineWork, matches, type MachineWork } from './machine-work';
import { handWork, researchRoute } from './research-pace';

const work = machineWork(STARTING_RULES);

const find = (id: string) => work.find((entry) => entry.id === id)!;

const rates = (entry: MachineWork, side: 'inputs' | 'outputs') =>
  Object.fromEntries(entry[side].map((amount) => [amount.item, perMinute(entry, amount)]));

test('machines state what they use and make in a minute', () => {
  assert.deepEqual(rates(find('extractor:scrap'), 'outputs'), { scrap: 120 });
  assert.deepEqual(rates(find('recycler'), 'inputs'), { scrap: 60 });
  assert.deepEqual(rates(find('recycler'), 'outputs'), { plate: 13.5, wire: 21, scrap: 12 });
  assert.deepEqual(rates(find('electrical-part'), 'inputs'), { plate: 10, wire: 20 });
  assert.equal(find('basic-research-kit').machine, 'medium-fabricator');
  assert(!work.some(({ id }) => id === 'metal-plate'), 'only hands recover plates from scrap');
});

test('the real factory runs at the rates the tool shows', () => {
  const definition = { ...worldFixture(), blockers: [], deposits: [] };
  const minutes = 4;
  for (const id of [
    'extractor:scrap',
    'deep-extractor:scrap',
    'recycler',
    'mechanical-part',
    'basic-research-kit',
  ]) {
    const entry = find(id);
    const side = factoryFixture(definition, (context) => new FactorySystem(context));
    side.deposits[0].deposit!.quantity = 100_000;
    const machine = side.add(entry.machine, 2, 2);
    for (const row of [12, 15]) {
      const turbine = side.add('wind-turbine', 2, row);
      side.resources.factory!.connections.push({
        id: `cable:${row}`,
        from: turbine.id,
        fromPort: 'power',
        to: machine.id,
        toPort: 'power',
      });
    }
    machine.machine!.recipe = entry.recipe ?? null;
    const supply = entry.inputs.map(({ item }) => ({ item, quantity: 40 }));
    const { input, output } = machine.machine!;
    const made: Record<string, number> = {};
    transact(input, [], supply, REGIONAL_OPENING.content);
    side.start();
    for (let tick = 0; tick < minutes * 60 * 20; tick++) {
      side.step();
      for (const slot of output.slots)
        if (slot) made[slot.item] = (made[slot.item] ?? 0) + slot.quantity;
      // Keep the machine fed and emptied, as perfect belts would.
      output.slots = emptyInventory(output.slots.length).slots;
      input.slots = emptyInventory(input.slots.length).slots;
      transact(input, [], supply, REGIONAL_OPENING.content);
    }
    for (const [item, rate] of Object.entries(rates(entry, 'outputs')))
      assert.equal(made[item] / minutes, rate, `${id} ${item}`);
  }
});

test('scrap extractors have their own speed', () => {
  const slower = machineWork(balanceRules({ numbers: { scrapExtractionSeconds: 4 } }));

  const made = (id: string) =>
    rates(
      slower.find((entry) => entry.id === id)!,
      'outputs',
    );

  assert.deepEqual(made('extractor:scrap'), { scrap: 60 });
  assert.deepEqual(made('extractor:coal'), { coal: 120 });
});

test('deep extractors keep twice the pace of the first, on scrap and on ore', () => {
  assert.deepEqual(rates(find('deep-extractor:scrap'), 'outputs'), { scrap: 240 });
  assert.deepEqual(rates(find('deep-extractor:iron-ore'), 'outputs'), { 'iron-ore': 240 });
  assert.equal(find('deep-extractor:scrap').watts, 300);
  // Plans stay on the machine that every factory starts with.
  assert(!planFactory(STARTING_RULES, request).rows.some(({ work: { id } }) => /^deep/.test(id)));
});

test('a machine lists what keeps pace with it on both sides', () => {
  const downstream = matches(find('extractor:scrap'), work, 'outputs');
  assert.equal(downstream.find((match) => match.work.id === 'recycler')?.count, 2);
  const kits = matches(
    work.find(({ machine }) => machine === 'laboratory')!,
    work,
    'inputs',
  );
  assert.deepEqual(
    kits.map(({ work: { id }, own, other, count }) => ({ id, own, other, count })),
    [{ id: 'basic-research-kit', own: 24, other: 7.5, count: 3.2 }],
  );
});

const request: PlanRequest = {
  goal: 'sorting-logistics',
  basis: 'extractors',
  amount: 1,
  plates: 'recycler',
  returnScrap: false,
};

const counts = (plan: ReturnType<typeof planFactory>) =>
  Object.fromEntries(plan.rows.map((row) => [row.work.id, Number(row.exact.toFixed(3))]));

test('a first laboratory factory balances from the extractor to the laboratory', () => {
  const plan = planFactory(STARTING_RULES, request);
  assert.deepEqual(counts(plan), {
    'extractor:scrap': 1,
    recycler: 2,
    'mechanical-part': 0.6,
    'electrical-part': 0.9,
    'basic-research-kit': 1.2,
    laboratory: 0.375,
  });
  assert.deepEqual(
    plan.surplus.map(({ item, perMinute: rate }) => [item, Math.round(rate)]),
    [
      ['wire', 24],
      ['scrap', 24],
    ],
  );
  // Scrap that goes round again needs more recyclers for the same extractor.
  const returned = planFactory(STARTING_RULES, { ...request, returnScrap: true });
  assert.equal(counts(returned)['recycler'], 2.5);
});

test('a plan can use smelters, and says so when it cannot be made', () => {
  const smelted = counts(
    planFactory(STARTING_RULES, {
      ...request,
      goal: 'electric-smelting',
      basis: 'laboratories',
      plates: 'coal-smelter',
    }),
  );
  assert(smelted['fire-iron-plate'] > 0 && smelted['extractor:coal'] > 0);
  assert.throws(
    () => planFactory(STARTING_RULES, { ...request, goal: 'plate', basis: 'laboratories' }),
    /Choose research/,
  );
});

test('changes are described, checked and kept to what differs', () => {
  const tuning = compactTuning({
    numbers: { recyclerSeconds: 6, recyclerInput: 8 },
    watts: { recycler: 120, extractor: 200 } satisfies Partial<Record<MachineKind, number>>,
    recipes: { 'mechanical-part': { seconds: 4 }, 'assemble-extractor': { seconds: 20 } },
    technologies: { 'coal-power': { costs: [{ item: 'research-kit', quantity: 30 }] } },
  });
  assert.deepEqual(tuning, {
    numbers: { recyclerSeconds: 6 },
    watts: { extractor: 200 },
    recipes: { 'assemble-extractor': { seconds: 20 } },
    technologies: { 'coal-power': { costs: [{ item: 'research-kit', quantity: 30 }] } },
  });
  const rules = balanceRules(tuning);
  assert.deepEqual(balanceProblems(rules), []);
  assert.deepEqual(
    balanceChanges(STARTING_RULES, rules).map(({ label, from, to }) => `${label}: ${from} → ${to}`),
    [
      'Recycler: seconds for each batch: 8 → 6',
      'Extractor: watts: 120 → 200',
      'Extractor: seconds in a machine: 12 → 20',
      'Research Coal power: cost: 20 Basic research kit → 30 Basic research kit',
    ],
  );
});

test('numbers that create or destroy material are refused', () => {
  const scrapless = balanceRules({ numbers: { recyclerInput: 6 } });
  assert.match(balanceProblems(scrapless)[0], /uses materials worth 6 scrap .* worth 8/);
  const plates = balanceRules({
    recipes: { 'mechanical-part': { inputs: [{ item: 'plate', quantity: 3 }] } },
  });
  assert.match(balanceProblems(plates).join(), /Mechanical part/);
  // A building is worth whatever it costs, so its price is free to change.
  const extractor = balanceRules({
    recipes: { 'assemble-extractor': { inputs: [{ item: 'plate', quantity: 9 }] } },
  });
  assert.deepEqual(balanceProblems(extractor), []);
  assert.equal(extractor.catalogue.content.items['extractor'].solidValue, 18);
  assert.deepEqual(extractor.catalogue.blueprints.find(({ id }) => id === 'extractor')!.inputs, [
    { item: 'plate', quantity: 9 },
  ]);
});

test('hand work counts everything back to scrap, and stops at machine-only items', () => {
  assert.deepEqual(handWork(STARTING_RULES, [{ item: 'electrical-part', quantity: 1 }]), {
    scrap: 4,
    salvageSeconds: 4,
    craftSeconds: 5,
  });
  assert.equal(handWork(STARTING_RULES, [{ item: 'survey-kit', quantity: 1 }]), null);
  assert.deepEqual(
    researchRoute(STARTING_RULES.catalogue.technologies, 'laboratory-research').map(({ id }) => id),
    [
      'improvised-tools',
      'material-recovery',
      'mechanical-assembly',
      'electrical-assembly',
      'basic-fabrication',
      'medium-fabrication',
      'laboratory-research',
    ],
  );
});
