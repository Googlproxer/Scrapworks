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
  const [scrap, coal] = [0, 1].map((site) => {
    side.deposits[site].deposit!.quantity = 100;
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
  side.start();
  for (let tick = 0; tick < 12 * 20; tick++) side.step();
  assert.equal(100 - scrap.deposit!.quantity, 12, '3 batches of scrap in 12 seconds');
  assert.equal(100 - coal.deposit!.quantity, 24, '6 batches of coal in 12 seconds');
});
