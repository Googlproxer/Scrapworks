import assert from 'node:assert/strict';
import { test } from 'vitest';
import { installFactoryMerge, type FactoryMergeScope } from '../../tests/acceptance/worker-factory';
import { factoryFixture } from '../../tests/support/factory-fixture';
import { worldFixture } from '../../tests/support/world-fixture';
import type { TransportFilters } from '../contracts/transport';
import { FactoryCache } from '../session/factory-cache';
import { FactorySystem } from './factory';
import { AttentionTracker, ListTracker } from './list-tracker';
import type { SimulationEntity } from './opening-context';

const LENGTH = 400;

/** A straight row of belts along the world's width, with the player at its start. */
function beltRow(length = LENGTH) {
  const base = worldFixture();
  const grid = { origin: { x: 0, z: 0 }, columns: LENGTH, rows: 4, metresPerCell: 1 };
  let system!: FactorySystem;
  const side = factoryFixture(
    {
      ...base,
      grid,
      terrain: Array<string>(grid.columns * grid.rows).fill('soil'),
      blockers: [],
      deposits: [],
    },
    (context) => (system = new FactorySystem(context)),
  );
  for (let column = 0; column < length; column++) side.add('conveyor', column, 1, { rotation: 1 });
  side.entities[0].transport!.units.push({ item: 'plate', lane: 0, progress: 0 });
  side.start();
  const { player } = side;

  const publish = (full = false) => system.publish(full).changes;

  return {
    ...side,
    publish,
    system,
    movePlayer: (x: number) => (player.transform!.position = { x, y: 0, z: 1 }),
  };
}

test('a belt is published when an item enters or leaves it, not while the item moves', () => {
  const row = beltRow(20);
  row.publish(true);
  const publications: string[][] = [];
  for (let tick = 0; tick < 20; tick++) {
    row.step();
    publications.push((row.publish().belts?.set ?? []).map(({ id }) => id));
  }
  const ids = row.entities.map(({ id }) => id);
  const moves = publications.filter((belts) => belts.length);
  assert(moves.length < 8, `${moves.length} publications for ${publications.length} ticks`);
  // Each hand-over names the belt that gave the item and the one that took it.
  assert(
    moves.some((belts) => belts.length === 2 && belts.includes(ids[1]) && belts.includes(ids[2])),
  );
});

test('a new sorter filter is published although nothing moved', () => {
  const row = beltRow(20);
  // The fixture adds conveyors and machines, so give a conveyor the other kind.
  const sorter = row.entities[10];
  sorter.building = { ...sorter.building!, buildingId: 'sorter' };
  row.resources.research['sorting-logistics'] = { unlocked: true, work: 0, consumed: {} };
  row.system.layoutChanged();
  row.step();
  row.publish(true);
  row.step();
  row.publish();
  const filters: TransportFilters = ['plate', null, null];
  const command = {
    type: 'transport-configure',
    target: sorter.id,
    turn: 'straight',
    filters,
  } as const;
  assert.equal(row.command(command, []).reason, null);
  row.step();
  assert.deepEqual(
    row.publish().belts?.set.map((belt) => [belt.id, belt.filters]),
    [[sorter.id, filters]],
  );
});

test('only belts near the player are published, and they follow the player', () => {
  const row = beltRow();
  const position = new Map(row.entities.map(({ id, building }) => [id, building!.position.x]));
  const shown = new Set((row.publish(true).belts?.set ?? []).map(({ id }) => id));
  for (let x = 0; x <= LENGTH; x += 10) {
    row.movePlayer(x);
    row.step();
    const { belts } = row.publish();
    for (const id of belts?.removed ?? []) assert(shown.delete(id));
    for (const { id } of belts?.set ?? []) shown.add(id);
    for (const [id, at] of position) {
      const distance = Math.abs(at - x);
      if (distance < 90) assert(shown.has(id), `Missing a belt ${distance} m away`);
      if (distance > 130) assert(!shown.has(id), `Published a belt ${distance} m away`);
    }
  }
});

test('nothing is published again when nothing changed, with or without a step between', () => {
  const row = beltRow(20);
  row.entities[0].transport!.units = [];
  const first = row.publish(true);
  for (const list of Object.values(first)) assert.equal(list.full, true);

  const nothing = () => Object.values(row.publish()).every((list: unknown) => list === undefined);

  assert(nothing());
  row.step();
  row.publish();
  row.step();
  assert(nothing());
  // A save writes every belt back to its record, and the next publication reads those.
  row.system.release();
  assert(nothing());
});

test('the browser probes rebuild the same factory as the page', () => {
  const row = beltRow(20);
  installFactoryMerge();
  const { mergeFactory } = globalThis as unknown as FactoryMergeScope;
  const cache = new FactoryCache();
  for (let tick = 0; tick < 30; tick++) {
    const update = row.system.publish(tick === 0);
    assert.deepEqual(mergeFactory(update), cache.apply(update));
    row.step();
  }
});

test('a garden is published once, when it is planted', () => {
  const row = beltRow(20);
  row.publish(true);
  assert.equal(row.publish().gardens, undefined);
  const garden = { id: 'garden:0', x: 5, z: 1, radius: 16 };
  row.resources.environment!.gardens = [garden];
  assert.deepEqual(row.publish().gardens, { full: false, set: [garden], removed: [] });
  row.step();
  assert.equal(row.publish().gardens, undefined);
  assert.deepEqual(new FactoryCache().apply(row.system.publish(true)).environment!.gardens, [
    garden,
  ]);
});

test('a list is read only when its source changes, and reports the difference', () => {
  const tracker = new ListTracker<{ id: string; to: string }>();
  const first = [
    { id: 'a', to: 'x' },
    { id: 'b', to: 'x' },
    { id: 'c', to: 'x' },
  ];
  assert.deepEqual(
    tracker.changes(first, () => first, true),
    { full: true, set: first, removed: [] },
  );
  assert.equal(
    tracker.changes(first, () => assert.fail('Read an unchanged list'), false),
    undefined,
  );
  const second = [
    { id: 'a', to: 'x' },
    { id: 'c', to: 'y' },
    { id: 'd', to: 'x' },
  ];
  assert.deepEqual(
    tracker.changes(second, () => second, false),
    { full: false, set: second.slice(1), removed: ['b'] },
  );
  const copy = structuredClone(second);
  assert.equal(
    tracker.changes(copy, () => copy, false),
    undefined,
  );
});

test('a very large factory reports each problem within a second, and drops it when it ends', () => {
  const entities = Array.from(
    { length: 200_000 },
    (_, at) => ({ id: `m${at}` }) as SimulationEntity,
  );
  const tracker = new AttentionTracker<'blocked'>();
  const blocked = new Set<number>();
  let visits = 0;

  const publish = (list = entities) =>
    tracker.changes(
      list,
      (node) => {
        visits++;
        return blocked.has(node) ? 'blocked' : undefined;
      },
      ({ id }) => ({ id }),
      false,
    );

  const second = () => {
    const seen: { set: string[]; removed: string[] } = { set: [], removed: [] };
    for (let tick = 0; tick < 20; tick++) {
      visits = 0;
      const changes = publish();
      assert(visits <= entities.length / 20);
      seen.set.push(...(changes?.set ?? []).map(({ id }) => id));
      seen.removed.push(...(changes?.removed ?? []));
    }
    return seen;
  };

  publish();
  blocked.add(5).add(150_000);
  assert.deepEqual(second(), { set: ['m5', 'm150000'], removed: [] });
  assert.deepEqual(second(), { set: [], removed: [] });
  blocked.delete(5);
  assert.deepEqual(second(), { set: [], removed: ['m5'] });
  // Taking the building away ends its problem at once.
  blocked.clear();
  assert.deepEqual(publish(entities.filter((_, at) => at !== 150_000)), {
    full: false,
    set: [],
    removed: ['m150000'],
  });
});
