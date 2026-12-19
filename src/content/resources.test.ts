import assert from 'node:assert/strict';
import { test } from 'vitest';
import { assertWorldDefinition } from '../contracts/world';
import { worldFixture } from '../../tests/support/world-fixture';
import { ITEM_NAMES, LEGACY_OPENING, REGIONAL_OPENING, REVISED_OPENING } from './opening';
import { machineMaterials } from './machine-materials';
import { depositSealed, isResourceId, RESOURCE_IDS, RESOURCES, resourceGate } from './resources';

test('every resource is a named item with the catalogue value and stack limit', () => {
  for (const catalogue of [LEGACY_OPENING, REVISED_OPENING, REGIONAL_OPENING])
    for (const id of RESOURCE_IDS) {
      const item = catalogue.content.items[id];
      assert.equal(item?.solidValue, RESOURCES[id].solidValue, id);
      assert.equal(item?.stackLimit, RESOURCES[id].stackLimit, id);
    }
  for (const id of RESOURCE_IDS) {
    assert.equal(ITEM_NAMES[id], RESOURCES[id].name);
    assert(machineMaterials('extractor', null).output.includes(id), id);
  }
});

test('gated resources open between empty and fully restored land', () => {
  const gated = RESOURCE_IDS.filter((id) => resourceGate(id) !== null);
  assert.deepEqual(gated, ['wetland-silt', 'lithium-salt']);
  for (const id of gated) {
    const gate = resourceGate(id)!;
    assert(gate > 0 && gate < 100, id);
  }
  assert.equal(resourceGate('scrap'), null);
});

test('only an unopened deposit of a gated resource is sealed', () => {
  assert.equal(depositSealed({ kind: 'scrap' }), false);
  assert.equal(depositSealed({ kind: 'rare-crystal' }), false);
  assert.equal(depositSealed({ kind: 'wetland-silt' }), true);
  assert.equal(depositSealed({ kind: 'wetland-silt', opened: true }), false);
});

test('world definitions accept every resource and refuse unknown deposit kinds', () => {
  assert(isResourceId('copper-ore'));
  assert(!isResourceId('gold'));
  assert(!isResourceId('toString'));
  for (const kind of RESOURCE_IDS) {
    const world = worldFixture();
    assertWorldDefinition({ ...world, deposits: [{ ...world.deposits[0], kind }] });
  }
  const world = worldFixture();
  assert.throws(
    () => assertWorldDefinition({ ...world, deposits: [{ ...world.deposits[0], kind: 'gold' }] }),
    /unsupported deposit kind/,
  );
});
