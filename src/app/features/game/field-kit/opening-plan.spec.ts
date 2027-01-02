import { Simulation } from '@simulation/ecs-runtime';
import { worldFixture } from '../../../../../tests/support/world-fixture';
import { editableView } from '../../../../testing/editable-view';
import { guideStep } from './opening-guide';
import { materialPlan } from './opening-plan';

function view() {
  const simulation = new Simulation(worldFixture());
  try {
    return editableView(simulation.view);
  } finally {
    simulation.dispose();
  }
}

it('shares available intermediate stock across needs and keeps commitments out of spendable stock', () => {
  const world = view();
  world.inventory = { plate: 2, wire: 1, scrap: 3, 'mechanical-part': 1 };
  world.opening!.state.handcraft = {
    id: 'plate-job',
    recipe: 'metal-plate',
    remaining: 0.5,
    inputs: [{ item: 'scrap', quantity: 2 }],
    unitsLeft: 2,
  };
  const before = structuredClone(world);
  const plan = materialPlan(world, { kind: 'craft', id: 'base-minifab', quantity: 1 });
  expect(plan.rawScrap).toBe(2);
  expect(plan.expected).toEqual([{ item: 'plate', quantity: 1 }]);
  expect(plan.missing).toContainEqual({ item: 'plate', quantity: 1 });
  expect(plan.missing).toContainEqual({ item: 'wire', quantity: 3 });
  expect(plan.unavailable).toContain('electrical-assembly');
  expect(world).toEqual(before);
});

it('quotes the remaining payment rather than charging the full research cost again', () => {
  const world = view();
  world.inventory = { plate: 1, wire: 1 };
  world.opening!.ledgers['electrical-assembly'] = {
    consumed: { plate: 1, wire: 1 },
    work: 3,
    unlocked: false,
  };
  const plan = materialPlan(world, { kind: 'research', id: 'electrical-assembly' });
  expect(plan.research[0][1]).toEqual([
    { item: 'plate', quantity: 1 },
    { item: 'wire', quantity: 2 },
  ]);
  expect(plan.rawScrap).toBe(1);
});

it('uses rebound input names in actionable salvage guidance', () => {
  const world = view();
  expect(
    guideStep(world, () => 1, {
      move: 'Left stick',
      salvage: 'H',
      toggle: 'Y',
      build: 'B',
      rotate: 'R',
      confirm: 'Click',
      interact: 'E',
    }).reason,
  ).toContain('Hold H or use Y to gather scrap.');
});

it('asks the player to approach scrap only while the nearest deposit is out of reach', () => {
  const instruction = (metres: number) => guideStep(view(), () => metres).instruction;

  expect(instruction(2)).toContain('Salvage the scrap deposit.');
  expect(instruction(2.4)).toContain('Approach live scrap · 3 m.');
});
