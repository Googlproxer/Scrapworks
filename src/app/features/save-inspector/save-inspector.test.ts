import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { emptyTransport } from '../../../content/transport';
import type { MachineKind, PlaceableKind } from '../../../contracts/factory';
import type { SaveSnapshot } from '../../../contracts/save';
import type { EntityData, SimulationSnapshot } from '../../../contracts/simulation';
import type { QuarterTurn } from '../../../contracts/world';
import { makeBuilding } from '../../../simulation/construction';
import { Simulation } from '../../../simulation/ecs-runtime';
import { newMachine } from '../../../simulation/factory';
import { automaticMaterialRoutes } from '../../../simulation/transport-topology';
import { objectSaveFixture } from '../../../../tests/support/object-save-fixture';
import { saveFixture } from '../../../../tests/support/save-fixture';
import { worldFixture } from '../../../../tests/support/world-fixture';
import { createBackup, readBackup } from '../../../persistence/save-backup';
import { inspectSave, readableCopy } from './inspected-save';
import { portViews, readFactory } from './save-factory';

function world(): SimulationSnapshot {
  const simulation = new Simulation(worldFixture());
  try {
    return simulation.capture();
  } finally {
    simulation.dispose();
  }
}

/** Put a building straight into a capture, at a chosen height. */
function place(
  save: SimulationSnapshot,
  kind: PlaceableKind,
  column: number,
  row: number,
  { rotation = 0 as QuarterTurn, y = 0 } = {},
): EntityData {
  const id = `building-${save.resources.nextEntityId++}`;
  const made = makeBuilding(save.definition, id, kind, { column, row }, rotation);
  const building = { ...made, position: { ...made.position, y } };
  const entity: EntityData = {
    id,
    kind: 'building',
    building,
    ...(kind === 'conveyor' || kind === 'sorter'
      ? { transport: emptyTransport() }
      : { machine: newMachine(kind as MachineKind, id, null) }),
  };
  save.entities.push(entity);
  return entity;
}

/** Record the links the game's own rules make. */
function connect(save: SimulationSnapshot): void {
  save.resources.factory = {
    connections: [],
    transport: {
      connections: automaticMaterialRoutes(save.entities).map((route) => ({
        ...route,
        id: `material-${save.resources.nextEntityId++}`,
        cooldown: 0,
        lastItem: null,
      })),
      cursors: {},
    },
  };
}

const inspect = (save: unknown) => inspectSave(save, 'test');

describe('save inspector', () => {
  it('reads everything in a save, from an object, a backup file or the older format', async () => {
    const original = world();
    const extractor = place(original, 'extractor', 2, 2);
    extractor.machine!.output.slots[0] = { item: 'scrap', quantity: 12 };
    const save = saveFixture(original);
    const { data } = await createBackup(save);
    for (const [envelope, sized] of [
      [save, true],
      [await readBackup(data), true],
      [objectSaveFixture(original), false],
    ] as const) {
      const inspected = inspect(envelope);
      assert.deepEqual(inspected.problems, []);
      assert.equal(inspected.metadata?.name, 'Fixture run');
      assert.equal(inspected.player?.kind, 'player');
      assert.deepEqual(
        inspected.entities.map(({ id }) => id).sort(),
        original.entities.map(({ id }) => id).sort(),
      );
      assert.equal(inspected.parts.length > 0, sized);
      const { byId } = readFactory(inspected);
      assert.deepEqual(byId.get(extractor.id)?.holding, [{ item: 'scrap', quantity: 12 }]);
      assert.equal(byId.get(extractor.id)?.name, 'Extractor');
      assert.equal(byId.get('scrap')?.name, 'Mixed scrap deposit');
      const copy = JSON.parse(readableCopy(inspected)) as { world: { entities: unknown[] } };
      assert.equal(copy.world.entities.length, original.entities.length - 1);
    }
  });

  it('keeps reading past a damaged part and names it', () => {
    const save = saveFixture(world());
    const damaged = {
      ...save,
      world: { ...save.world, resources: save.world.resources.slice(0, 5) },
    };
    const inspected = inspect(damaged);
    assert.match(inspected.problems[0], /^World totals and connections cannot be read/);
    assert.equal(inspected.entities.length, world().entities.length);
    assert.equal(readFactory(inspected).things.length, inspected.entities.length);

    const [region, ...others] = save.world.regions;
    const miscounted = {
      ...save,
      world: {
        ...save.world,
        regions: [{ ...region, entities: region.entities + 2 }, ...others],
      },
    };
    assert.match(inspect(miscounted).problems[0], /2 missing or unreadable things/);
    assert.match(inspect({ ...save, name: '' }).problems[0], /description is damaged/);
    assert.match(
      inspect({ ...save, mapKey: 'other' } satisfies SaveSnapshot).problems[0],
      /The game would refuse this save/,
    );
    assert.throws(() => inspect([]), /not a Scrapworks save/);
  });

  it('follows items from an extractor along a belt and stays quiet when all is well', () => {
    const save = world();
    const extractor = place(save, 'extractor', 2, 2);
    const first = place(save, 'conveyor', 3, 5);
    const second = place(save, 'conveyor', 3, 6);
    connect(save);
    const factory = readFactory(inspect(saveFixture(save)));
    assert.deepEqual(factory.findings, []);
    assert.deepEqual(
      factory.linksOf.get(first.id)?.map(({ from, to }) => [from, to]),
      [
        [extractor.id, first.id],
        [first.id, second.id],
      ],
    );
    const ports = portViews(factory, factory.byId.get(first.id)!);
    assert.deepEqual(
      ports.filter(({ linked }) => linked).map(({ port, target }) => [port, target]),
      [
        ['back', extractor.id],
        ['front', second.id],
      ],
    );
  });

  it('explains why touching buildings are not connected', () => {
    const save = world();
    const extractor = place(save, 'extractor', 2, 2, { y: 2 });
    const first = place(save, 'conveyor', 3, 5);
    place(save, 'conveyor', 3, 6);
    connect(save);
    const step = readFactory(inspect(saveFixture(save)));
    assert.equal(step.findings.length, 1);
    assert.deepEqual(step.findings[0].ids, [extractor.id, first.id]);
    assert.match(step.findings[0].detail, /heights differ by 2\.00 m/);
    const [port] = portViews(step, step.byId.get(extractor.id)!);
    assert.deepEqual([port.linked, port.target], [false, first.id]);

    // A side feed needs a belt behind the one it joins.
    const side = world();
    place(side, 'conveyor', 4, 5, { rotation: 1 });
    place(side, 'conveyor', 5, 5);
    connect(side);
    assert.match(
      readFactory(inspect(saveFixture(side))).findings[0].detail,
      /only takes items from a belt at its side/,
    );

    const lost = world();
    place(lost, 'extractor', 2, 2);
    place(lost, 'conveyor', 3, 5);
    connect(lost);
    lost.resources.factory!.transport!.connections = [];
    assert.match(
      readFactory(inspect(saveFixture(lost))).findings[0].detail,
      /loading the save will connect them/,
    );
  });

  it('reports references to missing things and groups states that need attention', () => {
    const save = world();
    const machines = [
      place(save, 'recycler', 2, 2),
      place(save, 'recycler', 8, 2),
      place(save, 'extractor', 12, 2),
    ];
    for (const { machine } of machines) machine!.status = 'no-power';
    machines[2].machine!.deposit = 'gone';
    connect(save);
    save.resources.factory!.connections = [
      { id: 'wire:1', from: machines[0].id, fromPort: 'power', to: 'building-0', toPort: 'power' },
    ];
    save.resources.nextEntityId = 3;
    const { findings } = readFactory(inspect(saveFixture(save)));
    assert.deepEqual(
      findings.map(({ severity, title }) => [severity, title]),
      [
        ['problem', 'A saved power connection leads to something that is not in the save'],
        ['problem', 'Extractor works a deposit that is not in the save'],
        ['problem', 'Extractor has an ID the game has not given out yet'],
        ['note', 'Extractor: no power'],
        ['note', 'Mixed-output recycler: no power'],
      ],
    );
    assert.deepEqual(findings.at(-1)?.ids, [machines[0].id, machines[1].id]);
  });
});
