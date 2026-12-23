import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { worldFixture } from '../../tests/support/world-fixture';
import type { EntityData } from '../contracts/simulation';
import { Simulation } from '../simulation/ecs-runtime';
import { packData } from './packed-data';
import { packWorld, SAVED_REGION_METRES, savedPlayer, unpackWorld } from './saved-world';

const owned: Simulation[] = [];
afterEach(() => {
  for (const simulation of owned.splice(0)) simulation.dispose();
});

function captured() {
  const simulation = new Simulation(worldFixture());
  owned.push(simulation);
  return { simulation, world: simulation.capture() };
}

const pile = (id: string, x: number, z: number): EntityData => ({
  id,
  kind: 'pile',
  transform: { position: { x, y: 0, z }, facing: 0, moving: false, sprinting: false },
  pile: { item: 'scrap', quantity: 1 },
});

test('a live world packs the same bytes as its capture and unpacks to that capture', () => {
  const { simulation, world } = captured();
  assert.deepEqual(simulation.save(), packWorld(world));
  assert.deepEqual(unpackWorld(simulation.save(), world.definition), world);
});

test('entities are grouped by map region, with the player apart, and return in ID order', () => {
  const { world } = captured();
  const edge = SAVED_REGION_METRES;
  world.entities.push(
    pile('pile:9', -0.5, 0),
    pile('pile:10', edge, 0),
    pile('pile:2', 0, edge - 1),
  );
  const saved = packWorld(world);
  assert.deepEqual(
    saved.regions.map(({ column, row, entities }) => [column, row, entities]),
    [
      [
        -1,
        0,
        world.entities.filter((e) => e.kind !== 'player' && e.transform!.position.x < 0).length,
      ],
      [0, 0, 1],
      [1, 0, 1],
    ],
  );
  assert.equal(savedPlayer(saved).kind, 'player');
  const ids = unpackWorld(saved, world.definition).entities.map((entity) => entity.id);
  assert.deepEqual(ids, world.entities.map((entity) => entity.id).sort());
});

test('another map, a wrong count and damaged regions are refused', () => {
  const { world } = captured();
  const saved = packWorld(world);
  assert.throws(
    () =>
      unpackWorld(saved, { ...world.definition, terrain: [...world.definition.terrain, 'soil'] }),
    /map has changed/,
  );
  const [first, ...rest] = saved.regions;

  const withRegion = (bytes: Uint8Array, entities = first.entities) =>
    unpackWorld({ ...saved, regions: [{ ...first, bytes, entities }, ...rest] }, world.definition);

  assert.throws(() => withRegion(first.bytes, first.entities + 1), /entity count/);
  assert.throws(() => withRegion(first.bytes.slice(0, -1)), /ends early/);
  assert.throws(() => withRegion(packData([null]), 1), /entity count/);
});
