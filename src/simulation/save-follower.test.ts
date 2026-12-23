import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { FollowedSave } from '../../tests/support/followed-save';
import { worldFixture } from '../../tests/support/world-fixture';
import { OPENING_CONTENT, OPENING_TECHNOLOGIES } from '../content/opening';
import type { WorldCommand } from '../contracts/world';
import { unpackWorld } from '../core/saved-world';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { SaveAssembler } from './save-assembler';

const still = { x: 0, z: 0, sprint: false };
const owned: Simulation[] = [];
afterEach(() => {
  for (const simulation of owned.splice(0)) simulation.dispose();
});

/** Every technology, and a bag of parts to build with. */
function workshop(): Simulation {
  const initial = new Simulation(worldFixture(), { contentVersion: OPENING_CONTENT.version });
  owned.push(initial);
  const snapshot = initial.capture();
  const player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  for (const technology of OPENING_TECHNOLOGIES)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  Object.assign(player.inventory!.slots, [
    { item: 'conveyor', quantity: 10 },
    { item: 'sorter', quantity: 1 },
    { item: 'solar-panel', quantity: 1 },
    { item: 'pipe', quantity: 3 },
  ]);
  const simulation = new Simulation(snapshot.definition, { snapshot });
  owned.push(simulation);
  return simulation;
}

function command(simulation: Simulation, value: WorldCommand): void {
  const [result] = simulation.step(still, [value]).commandResults;
  assert.deepEqual(result, { accepted: true, reason: null }, value.type);
}

const place = (
  simulation: Simulation,
  equipment: 'conveyor' | 'sorter' | 'solar-panel' | 'pipe',
  column: number,
  row: number,
) =>
  command(simulation, {
    type: 'factory-place',
    equipment,
    cell: { column, row },
    rotation: 0,
  });

const buildings = (simulation: Simulation) =>
  simulation.capture().entities.filter(({ building }) => building);

test.each([true, false])(
  'a save matches a whole copy as the factory is built, changed and removed (sent ahead: %s)',
  (ahead) => {
    const simulation = workshop();
    const saves = new FollowedSave();

    const check = (label: string) => {
      if (ahead) for (let tick = 0; tick < 3; tick++) saves.follow(simulation);
      saves.check(simulation, label);
      simulation.step({ x: 1, z: 0, sprint: false });
      saves.check(simulation, `${label}, one step later`);
    };

    check('an empty world');
    for (const row of [10, 11]) place(simulation, 'conveyor', 9, row);
    check('two belts');
    place(simulation, 'sorter', 9, 12);
    place(simulation, 'solar-panel', 11, 13);
    check('a sorter and a panel');
    const sorter = buildings(simulation).find((e) => e.building!.buildingId === 'sorter')!.id;
    command(simulation, {
      type: 'transport-configure',
      target: sorter,
      turn: 'straight',
      filters: ['plate', null, 'scrap'],
    });
    check('new filters');
    const [belt] = buildings(simulation).map(({ id }) => id);
    command(simulation, { type: 'factory-dismantle', target: belt, confirmed: true });
    check('a removed belt');
    for (const row of [10, 11, 12]) place(simulation, 'pipe', 12, row);
    check('three pipes');
    saves.check(simulation, 'a new save worker', true);
    check('after a new save worker');
  },
);

test('a save worker drops what is long gone and still matches', () => {
  const simulation = workshop();
  const saves = new FollowedSave();
  place(simulation, 'conveyor', 9, 10);
  for (let round = 0; round < 4; round++) {
    place(simulation, 'conveyor', 9, 11);
    saves.check(simulation, `round ${round}, two belts`);
    const newest = buildings(simulation).find(({ building }) => building!.cell.row === 11)!.id;
    command(simulation, { type: 'factory-dismantle', target: newest, confirmed: true });
    saves.check(simulation, `round ${round}, one belt`);
  }
  assert(saves.heldBytes < 1000, `Holds ${saves.heldBytes} bytes for one belt`);
});

test('what happens after the copy is not in the save', () => {
  const simulation = workshop();
  for (const row of [10, 11]) place(simulation, 'conveyor', 9, row);
  const expected = simulation.capture();
  // Sending the frame to the worker copies it at once, as this does.
  const frame = structuredClone(simulation.save());
  place(simulation, 'conveyor', 9, 12);
  const next = structuredClone(simulation.save());

  const assembler = new SaveAssembler();
  assert.deepEqual(unpackWorld(assembler.save(frame), expected.definition), expected);
  assert.deepEqual(unpackWorld(assembler.save(next), expected.definition), simulation.capture());
});

test('a loaded save continues exactly as the game that was saved', () => {
  const simulation = workshop();
  for (const row of [10, 11]) place(simulation, 'conveyor', 9, row);
  const saved = new FollowedSave().check(simulation, 'before loading');
  const loaded = new Simulation(simulation.definition, { snapshot: preparePlayerSave(saved) });
  owned.push(loaded);
  for (let step = 0; step < 100; step++) {
    simulation.step({ x: 1, z: 0, sprint: false });
    loaded.step({ x: 1, z: 0, sprint: false });
  }
  assert.deepEqual(loaded.capture(), simulation.capture());
  new FollowedSave().check(loaded, 'a loaded game');
});

test('a frame that does not match what was sent is refused', () => {
  const simulation = workshop();
  for (const row of [10, 11]) place(simulation, 'conveyor', 9, row);
  simulation.save();
  // A new save worker never received the first frame.
  assert.throws(() => new SaveAssembler().save(simulation.save()), /do(es)? not match|missing/);
});
