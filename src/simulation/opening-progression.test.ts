import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  LEGACY_OPENING,
  NEW_GAME_OPENING,
  personalWorkSeconds,
  REVISED_OPENING,
  validateOpeningCatalogue,
} from '../content/opening';
import type { OpeningCommand } from '../contracts/opening';
import { decodeSave } from '../persistence/save-codec';
import { saveFixture } from '../../tests/support/save-fixture.ts';
import { worldFixture } from '../../tests/support/world-fixture';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';

const still = { x: 0, z: 0, sprint: false };

test('both catalogues conserve stock and keep their separate personal and industrial clocks', () => {
  for (const catalogue of [LEGACY_OPENING, REVISED_OPENING]) {
    validateOpeningCatalogue(catalogue.recipes, catalogue.technologies, catalogue);
    const revised = catalogue === REVISED_OPENING;

    const find = (id: string) => catalogue.recipes.find((recipe) => recipe.id === id)!;

    assert.equal(find('mechanical-part').seconds, 4);
    assert.equal(personalWorkSeconds(find('mechanical-part')), revised ? 2 : 4);
    assert.equal(find('assemble-solar-panel').seconds, 12);
    assert.equal(personalWorkSeconds(find('assemble-solar-panel')), revised ? 6 : 12);
    assert.equal(catalogue.content.items['solar-panel'].solidValue, revised ? 10 : 18);
    assert.equal(catalogue.content.items.recycler.solidValue, revised ? 14 : 32);
    assert.equal(find('assemble-conveyor').outputs[0].quantity, 2);
    assert.equal(
      find('assemble-conveyor').technology,
      revised ? 'basic-logistics' : 'sorting-logistics',
    );

    const value = (items: readonly { item: string; quantity: number }[]) =>
      items.reduce(
        (total, item) => total + catalogue.content.items[item.item].solidValue * item.quantity,
        0,
      );

    const openingCost = catalogue.technologies
      .slice(0, 5)
      .reduce((total, tech) => total + value(tech.costs), 0);
    assert.equal(
      openingCost + value(find('scrap-prybar').inputs) + value(find('base-minifab').inputs),
      revised ? 45 : 60,
    );
  }
});

test('fresh profiles persist planned descendants, reject invalid moves and require an exact cascade', () => {
  const sim = new Simulation(worldFixture());
  let restored: Simulation | undefined;
  try {
    const issue = (command: OpeningCommand) => sim.step(still, [command]).commandResults[0];

    const queue = (technology: string) =>
      issue({ type: 'research-queue', action: 'add', technology });

    const path = [
      'improvised-tools',
      'material-recovery',
      'mechanical-assembly',
      'basic-logistics',
    ];
    assert(!queue('basic-logistics').accepted);
    path.forEach((id) => assert(queue(id).accepted));
    assert(
      !issue({ type: 'research-queue', action: 'move', technology: path[2], index: 0 }).accepted,
    );
    assert(
      !issue({
        type: 'research-queue',
        action: 'remove',
        technology: path[1],
        group: path.slice(1, 3),
      }).accepted,
    );
    const save = decodeSave(
      saveFixture(sim.capture(), 'planned', 'planned-save', '2026-12-06T00:00:00.000Z'),
    );
    assert.equal(save.world.contentVersion, NEW_GAME_OPENING.content.version);
    restored = new Simulation(save.world.definition, { snapshot: preparePlayerSave(save.world) });
    assert.deepEqual(restored.view.opening?.state.researchQueue, path);
    assert(
      issue({ type: 'research-queue', action: 'remove', technology: path[1], group: path.slice(1) })
        .accepted,
    );
    assert.deepEqual(sim.view.opening?.state.researchQueue, path.slice(0, 1));
    assert.equal(sim.view.opening?.ledgers[path[1]].work, 0);
  } finally {
    restored?.dispose();
    sim.dispose();
  }
});

test('an original run retains a partially paid old ledger and a committed old handcraft operation', () => {
  const sim = new Simulation(worldFixture(), { contentVersion: LEGACY_OPENING.content.version });
  let restored: Simulation | undefined;
  try {
    const old = sim.capture();
    old.resources.research['improvised-tools'] = {
      consumed: { scrap: 4 },
      work: 6,
      unlocked: true,
    };
    old.resources.research['material-recovery'] = {
      consumed: { scrap: 5 },
      work: 7.5,
      unlocked: false,
    };
    const player = old.entities.find((entity) => entity.kind === 'player')!;
    player.opening!.researchQueue = ['material-recovery', 'mechanical-assembly'];
    player.opening!.handcraftVisible = true;
    player.opening!.handcraft = {
      id: 'legacy-job',
      recipe: 'scrap-prybar',
      remaining: 2,
      unitsLeft: 1,
      inputs: [{ item: 'scrap', quantity: 4 }],
    };
    restored = new Simulation(old.definition, { snapshot: preparePlayerSave(old) });
    assert.equal(restored.capture().contentVersion, LEGACY_OPENING.content.version);
    assert.deepEqual(restored.capture().resources.research, old.resources.research);
    assert.deepEqual(restored.view.opening?.state.handcraft, player.opening!.handcraft);
    assert.throws(
      () => preparePlayerSave({ ...old, contentVersion: REVISED_OPENING.content.version }),
      /research contribution/,
    );
  } finally {
    restored?.dispose();
    sim.dispose();
  }
});

test('both profiles save direct material connections before belt research and return their own building', () => {
  const world = { ...worldFixture(), spawn: { x: -1.15, y: 0, z: -0.8 } };
  for (const catalogue of [LEGACY_OPENING, REVISED_OPENING]) {
    const initial = new Simulation(world, { contentVersion: catalogue.content.version });
    const seed = initial.capture();
    initial.dispose();
    for (const id of [
      'improvised-tools',
      'material-recovery',
      'mechanical-assembly',
      'electrical-assembly',
      'extraction',
      'mixed-recycling',
    ]) {
      const tech = catalogue.technologies.find((entry) => entry.id === id)!;
      seed.resources.research[id] = {
        unlocked: true,
        work: tech.seconds,
        consumed: Object.fromEntries(tech.costs.map(({ item, quantity }) => [item, quantity])),
      };
    }
    const stock = seed.entities.find((entity) => entity.id === seed.resources.playerId)!.inventory!;
    for (const [index, item] of ['extractor', 'recycler', 'conveyor'].entries())
      stock.slots[index] = { item, quantity: 1 };
    const sim = new Simulation(world, { snapshot: seed });
    try {
      const placement = sim.step(still, [
        {
          type: 'factory-place',
          equipment: 'extractor',
          cell: { column: 7, row: 11 },
          rotation: 2,
        },
        { type: 'factory-place', equipment: 'recycler', cell: { column: 7, row: 8 }, rotation: 2 },
        { type: 'factory-place', equipment: 'conveyor', cell: { column: 8, row: 8 }, rotation: 2 },
      ]);
      assert.deepEqual(
        placement.commandResults.map((result) => result.reason),
        [null, null, 'locked'],
      );
      const saved = preparePlayerSave(sim.capture());
      assert.equal(saved.resources.factory!.transport!.connections.length, 1);
      const recycler = sim.view.buildings.find((building) => building.buildingId === 'recycler')!;
      assert(
        sim.step(still, [{ type: 'factory-dismantle', target: recycler.id }]).commandResults[0]
          .accepted,
      );
      assert.equal(sim.view.inventory['recycler'], 1);
      assert.equal(sim.view.inventory['scrap'] ?? 0, 0);
    } finally {
      sim.dispose();
    }
  }
});
