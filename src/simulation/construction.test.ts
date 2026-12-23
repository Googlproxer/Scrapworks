import { LEGACY_OPENING } from '../content/opening';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildingCells,
  buildingColliders,
  buildingPort,
  clearanceCells,
  MAX_PORT_STEP,
  placementAnchor,
  placementCursor,
} from '../content/machinery-spatial';
import { OPENING_TECHNOLOGIES } from '../content/opening';
import { facingPorts } from '../content/transport';
import { pipePlacement } from '../content/environment';
import { cellKey, constructionGrid, depositCell, worldToCell } from '../core/world-grid';
import type { PlaceableKind } from '@contracts/factory';
import type { GridCell, QuarterTurn, WorldDefinition } from '@contracts/world';
import { worldFixture } from '../../tests/support/world-fixture';
import {
  authoredReservation,
  ConstructionIndex,
  makeBuilding,
  shorelineCell,
} from './construction';
import { checkConstructionSite, validateIndexedPlacement } from './factory-placement';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { automaticFluidRoutes } from './fluid-topology';

const still = { x: 0, z: 0, sprint: false };

test('construction cells share authored bounds and project reservations without moving authored entities', () => {
  const world = worldFixture();
  const grid = constructionGrid(world.grid);
  assert.deepEqual(grid, { origin: { x: -10, z: -10 }, columns: 20, rows: 20, metresPerCell: 1 });
  assert.deepEqual(worldToCell(grid, { x: -10, y: 0, z: -10 }), { column: 0, row: 0 });
  assert.equal(worldToCell(grid, { x: 10, y: 0, z: -10 }), null);
  assert.deepEqual(authoredReservation(world, world.deposits[0]), [
    { column: 6, row: 10 },
    { column: 7, row: 10 },
    { column: 6, row: 11 },
    { column: 7, row: 11 },
  ]);
});

test('the asymmetric footprint, compound collision and separate back ports rotate around one anchor', () => {
  const world = worldFixture();
  const anchor = { column: 8, row: 12 };
  const angles = [0, 1, 2, 3] as const;
  const back = angles.map((turn) => {
    const body = makeBuilding(world, 'recycler', 'recycler', anchor, turn);
    assert.equal(buildingCells(body).length, 5);
    assert.deepEqual(buildingCells(body)[0], anchor);
    assert.equal(buildingColliders(body).length, 2);
    assert.notDeepEqual(
      buildingPort(body, 'back')!.position,
      buildingPort(body, 'back-2')!.position,
    );
    return buildingPort(body, 'back')!.cell;
  });
  assert.deepEqual(back, [
    { column: 9, row: 12 },
    { column: 8, row: 11 },
    { column: 7, row: 12 },
    { column: 8, row: 13 },
  ]);
  const source = makeBuilding(world, 'belt', 'conveyor', { column: 9, row: 11 }, 0);
  const target = makeBuilding(world, 'recycler', 'recycler', anchor, 0);
  assert(facingPorts(source, 'front', target, 'back'));

  const raised = (y: number) => ({ ...target, position: { ...target.position, y } });

  assert(facingPorts(source, 'front', raised(MAX_PORT_STEP), 'back'));
  assert(facingPorts(raised(-MAX_PORT_STEP), 'back', source, 'front'));
  assert(!facingPorts(source, 'front', raised(MAX_PORT_STEP + 0.01), 'back'));
});

test('same-tick placement and recovery release and reclaim cells without spending rejected stock', () => {
  const world = { ...worldFixture(), spawn: { x: 2.8, y: 0, z: 1.3 }, blockers: [], deposits: [] };
  const empty = new Simulation(world, { contentVersion: LEGACY_OPENING.content.version });
  const snapshot = empty.capture();
  empty.dispose();
  for (const t of OPENING_TECHNOLOGIES)
    snapshot.resources.research[t.id] = {
      unlocked: true,
      work: t.seconds,
      consumed: Object.fromEntries(t.costs.map((s) => [s.item, s.quantity])),
    };
  const bag = snapshot.entities.find((entity) => entity.inventory)!.inventory!;
  bag.slots[0] = { item: 'recycler', quantity: 2 };
  bag.slots[1] = { item: 'conveyor', quantity: 1 };
  const sim = new Simulation(world, { snapshot });
  try {
    const build = {
      type: 'factory-place',
      equipment: 'recycler',
      cell: { column: 10, row: 12 },
      rotation: 0,
    } as const;
    const results = sim.step(still, [
      build,
      build,
      {
        type: 'factory-place',
        equipment: 'conveyor',
        cell: { column: 12, row: 13 },
        rotation: 0,
      },
      { type: 'factory-dismantle', target: 'building-1' },
      build,
    ]);
    assert.deepEqual(
      results.commandResults.map((r) => r.reason),
      [null, 'occupied', null, null, null],
    );
    // Recovery returns the first recycler itself, so one of the two stays in the bag.
    assert.equal(sim.view.inventory['recycler'] ?? 0, 1);
    const restored = new Simulation(world, { snapshot: preparePlayerSave(sim.capture()) });
    try {
      assert.deepEqual(sim.capture(), restored.capture());
      const index = new ConstructionIndex(world, restored.view.buildings);
      assert.equal(index.buildingAt({ column: 12, row: 13 })?.buildingId, 'conveyor');
      assert.equal(index.buildingAt({ column: 11, row: 13 })?.buildingId, 'recycler');

      const overlapping = restored.capture();
      const belt = overlapping.entities.find(
        (entity) => entity.building?.buildingId === 'conveyor',
      )!;
      belt.building = makeBuilding(world, belt.id, 'conveyor', { column: 11, row: 13 }, 0);
      assert.throws(() => preparePlayerSave(overlapping), /Overlapping\/invalid factory footprint/);

      for (let tick = 0; tick < 10; tick++) restored.step({ ...still, x: 1 });
      for (let tick = 0; tick < 30; tick++) restored.step({ ...still, z: 1 });
      for (let tick = 0; tick < 20; tick++) restored.step({ ...still, x: -1 });
      assert(restored.view.player.position.x < 2.6, 'The player enters the walkable recess');
      assert(
        restored.view.player.position.x > 2.2,
        'The inset compound part still obstructs movement',
      );
    } finally {
      restored.dispose();
    }
  } finally {
    sim.dispose();
  }
});

test('shoreline attachments use the authored water cell after rotation, leaving land support on every occupied cell', () => {
  const base = worldFixture();
  const terrain = [...base.terrain];
  terrain[5 * base.grid.columns + 6] = 'water';
  const world: WorldDefinition = { ...base, blockers: [], deposits: [], terrain };
  const index = new ConstructionIndex(world);
  const anchor: GridCell = { column: 10, row: 11 };

  for (const equipment of ['water-pump', 'water-return'] as const) {
    const facingLake = makeBuilding(world, equipment, equipment, anchor, 1);
    const facingLand = makeBuilding(world, equipment, equipment, anchor, 0);
    assert.equal(shorelineCell(world, facingLake), 56);
    assert(checkConstructionSite(index, facingLake, () => false).valid);
    assert.equal(checkConstructionSite(index, facingLand, () => false).reason, 'shoreline');
  }
});

test('all nine extractor tiles can claim the deposit in every orientation', () => {
  const world = worldFixture();
  const index = new ConstructionIndex(world);
  const deposit = depositCell(world.grid, world.deposits[0])!;
  assert.deepEqual(deposit, { column: 7, row: 11 });
  for (const rotation of [0, 1, 2, 3] as const) {
    const template = makeBuilding(world, 'extractor', 'extractor', { column: 0, row: 0 }, rotation);
    for (const offset of buildingCells(template)) {
      const cell = { column: deposit.column - offset.column, row: deposit.row - offset.row };
      const building = makeBuilding(world, 'extractor', 'extractor', cell, rotation);
      assert.equal(checkConstructionSite(index, building, () => true).deposit, 'scrap');
    }
  }
  const stranded = makeBuilding(world, 'extractor', 'extractor', { column: 4, row: 9 }, 0);
  assert.equal(checkConstructionSite(index, stranded, () => true).reason, 'deposit-required');
});

test('an extractor is reachable from its nearest occupied tile', () => {
  const index = new ConstructionIndex(worldFixture());
  const anchor = { column: 6, row: 10 };

  const at = (x: number) =>
    validateIndexedPlacement(
      index,
      { position: { x, y: 0, z: 1.5 }, moving: false, sprinting: false, facing: 0 },
      'extractor',
      anchor,
      0,
      () => true,
    );

  assert(at(0.8).valid);
  assert.equal(at(1.2).reason, 'out-of-reach');
  assert.equal(at(-1.1).reason, 'player-overlap');
});

test('3 × 3 and 2 × 2 footprints stay put under the same pointer tile for all four rotations', () => {
  const world = worldFixture();
  const cursor = { column: 12, row: 13 };
  for (const kind of ['extractor', 'basic-fabricator'] as const) {
    const occupancies = ([0, 1, 2, 3] as const).map((rotation) => {
      const building = makeBuilding(
        world,
        'preview',
        kind,
        placementAnchor(kind, cursor, rotation),
        rotation,
      );
      assert.deepEqual(placementCursor(building), cursor);
      return buildingCells(building).map(cellKey).sort();
    });
    for (const cells of occupancies) assert.deepEqual(cells, occupancies[0]);
  }
});

test('an existing native save acquires centred deposits without changing the authored map or stock', () => {
  const world = worldFixture();
  const initial = new Simulation(world, { contentVersion: LEGACY_OPENING.content.version });
  const snapshot = initial.capture();
  initial.dispose();
  const deposit = snapshot.entities.find((entity) => entity.deposit)!;
  deposit.transform!.position = { ...world.deposits[0].position };
  deposit.deposit!.quantity = 79;
  rebuildPhysics(snapshot);

  const restored = new Simulation(world, { snapshot: preparePlayerSave(snapshot) });
  try {
    assert.deepEqual(restored.view.deposits[0].position, { x: -2.5, y: 0, z: 1.5 });
    assert.equal(restored.view.deposits[0].quantity, 79);
    const saved = preparePlayerSave(restored.capture());
    assert.deepEqual(saved.definition, snapshot.definition);
    const again = new Simulation(world, { snapshot: saved });
    try {
      assert.deepEqual(again.capture(), saved);
    } finally {
      again.dispose();
    }
  } finally {
    restored.dispose();
  }
});

test('operational clearance prevents conflicting construction while leaving that cell unoccupied', () => {
  const world = { ...worldFixture(), blockers: [], deposits: [] };
  const solar = makeBuilding(world, 'solar', 'solar-panel', { column: 10, row: 10 }, 1);
  const [cell] = clearanceCells(solar);
  const belt = makeBuilding(world, 'belt', 'conveyor', cell, 0);
  const index = new ConstructionIndex(world, [solar]);
  assert.equal(index.buildingAt(cell), undefined);
  assert.deepEqual(checkConstructionSite(index, belt, () => false).invalidCells, [cell]);
  index.remove(solar);
  assert(checkConstructionSite(index, belt, () => false).valid);
  index.add(belt);
  assert.equal(checkConstructionSite(index, solar, () => false).reason, 'clearance');
});

test('the same prototype factory fits loose and compact layouts with material and water routes', () => {
  const base = worldFixture();
  const terrain = [...base.terrain];
  for (const column of [5, 6, 7]) terrain[8 * base.grid.columns + column] = 'water';
  const world = { ...base, terrain };

  const layout = (labColumn: number, labRow: number, pumpColumn: number) => {
    const index = new ConstructionIndex(world);

    const place = (
      equipment: PlaceableKind,
      column: number,
      row: number,
      rotation: QuarterTurn = 0,
    ) => {
      const cell = { column, row };
      let building = makeBuilding(
        world,
        `${equipment}-${column}-${row}`,
        equipment,
        cell,
        rotation,
      );
      const site = checkConstructionSite(index, building, () => true);
      assert(site.valid, `${equipment} at ${column}, ${row}: ${site.reason}`);
      if (equipment === 'pipe') {
        const shape = pipePlacement(building, (neighbour) => index.buildingAt(neighbour));
        building = { ...building, rotation: shape.rotation, pipeTurn: shape.turn };
      }
      index.add(building);
      return building;
    };

    const extractor = place('extractor', 5, 9);
    const recycler = place('recycler', 7, 12);
    const fabricator = place('basic-fabricator', 8, 16);
    const lab = place('laboratory', labColumn, labRow);
    const feed = place('conveyor', 6, 12);
    const beltA = place('conveyor', 8, 14);
    const beltB = place('conveyor', 8, 15);
    const pump = place('water-pump', pumpColumn, 14);
    const pipeA = place('pipe', pumpColumn, 13, 3);
    const pipeB = place('pipe', pumpColumn - 1, 13);
    const junction = place('pipe-junction', pumpColumn - 1, 14);

    assert(facingPorts(extractor, 'front', feed, 'back'));
    assert(facingPorts(feed, 'right', recycler, 'left'));
    assert(facingPorts(recycler, 'front', beltA, 'back'));
    assert(facingPorts(beltA, 'front', beltB, 'back'));
    assert(facingPorts(beltB, 'front', fabricator, 'back'));
    const routes = automaticFluidRoutes([pump, pipeA, pipeB, junction]);
    for (const [a, b] of [
      [pump, pipeA],
      [pipeA, pipeB],
      [pipeB, junction],
    ])
      assert(
        routes.some(
          (edge) =>
            (edge.from === a.id && edge.to === b.id) ||
            (edge.bidirectional && edge.to === a.id && edge.from === b.id),
        ),
      );

    const onBlocker = makeBuilding(world, 'blocked', 'conveyor', { column: 12, row: 8 }, 0);
    const inWater = makeBuilding(world, 'flooded', 'pipe', { column: 10, row: 16 }, 0);
    assert.equal(checkConstructionSite(index, onBlocker, () => true).reason, 'occupied');
    assert.equal(checkConstructionSite(index, inWater, () => true).reason, 'terrain');

    const buildings = [
      extractor,
      recycler,
      fabricator,
      lab,
      feed,
      beltA,
      beltB,
      pump,
      pipeA,
      pipeB,
      junction,
    ];
    const cells = buildings.flatMap(buildingCells);
    const columns = cells.map(({ column }) => column);
    return { index, width: Math.max(...columns) - Math.min(...columns) + 1 };
  };

  const loose = layout(15, 10, 14);
  const compact = layout(4, 13, 10);
  const recess = { column: 9, row: 13 };
  assert.equal(loose.index.buildingAt(recess), undefined);
  assert.equal(compact.index.buildingAt(recess)?.buildingId, 'pipe');
  assert(compact.width < loose.width);
});
