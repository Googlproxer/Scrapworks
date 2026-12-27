import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { factoryFixture } from '../../tests/support/factory-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import { FactorySystem } from './factory';

vi.mock('../testing/untuned-balance', () => ({
  BALANCE_TUNING: { numbers: { scrapExtractionSeconds: 4 } },
}));

test('a slower scrap extractor leaves the other resources at their own speed', () => {
  const definition = { ...worldFixture(), blockers: [], deposits: [] };
  const side = factoryFixture(definition, (context) => new FactorySystem(context));
  const [scrap, coal] = poweredExtractors(side, [100, 100]);
  side.start();
  for (let tick = 0; tick < 12 * 20; tick++) side.step();
  assert.equal(100 - scrap.deposit!.quantity, 12, '3 batches of scrap in 12 seconds');
  assert.equal(100 - coal.deposit!.quantity, 24, '6 batches of coal in 12 seconds');
});

test('collision is rebuilt only when a deposit runs out, not at every extraction', () => {
  const definition = { ...worldFixture(), blockers: [], deposits: [] };
  let factory!: FactorySystem;
  const side = factoryFixture(definition, (context) => (factory = new FactorySystem(context)));
  // Two batches of four.
  const [scrap] = poweredExtractors(side, [8]);
  side.start();
  const rebuilds: number[] = [];
  for (let tick = 0; tick < 12 * 20; tick++) {
    side.step();
    if (factory.collisionChanged) rebuilds.push(scrap.deposit!.quantity);
  }
  assert.deepEqual(rebuilds, [0]);
});

function poweredExtractors(side: ReturnType<typeof factoryFixture>, quantities: number[]) {
  return quantities.map((quantity, site) => {
    side.deposits[site].deposit!.quantity = quantity;
    const machine = side.add('extractor', 2 + site * 4, 2, { site });
    const turbine = side.add('wind-turbine', 2 + site * 4, 12);
    side.resources.factory!.connections.push({
      id: `cable:${site}`,
      from: turbine.id,
      fromPort: 'power',
      to: machine.id,
      toPort: 'power',
    });
    return side.deposits[site];
  });
}
