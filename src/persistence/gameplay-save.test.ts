import { openedWorld, savedCopy, saveFixture } from '../../tests/support/save-fixture.ts';
import { assertContinues } from '../../tests/support/loaded-world.ts';
import { nativePhysics } from '../../tests/support/native-physics.ts';
import { objectSaveFixture } from '../../tests/support/object-save-fixture.ts';
import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { Simulation } from '../simulation/ecs-runtime';
import { preparePlayerSave } from '../simulation/player-save';
import { GameSession } from '../session/game-session';
import { InlineSimulationPort } from '../../tools/testing/inline-simulation-port';
import { worldFixture } from '../../tests/support/world-fixture';
import { OPENING_CONTENT, OPENING_TECHNOLOGIES } from '../content/opening';
import type { SaveSnapshot } from '../contracts/save';
import type { SimulationSnapshot } from '../contracts/simulation';
import { packWorld } from '../core/saved-world';
import { decodeSave } from './save-codec';
import { createBackup, readBackup } from './save-backup';
import { MemorySaveRepository, SaveConflictError } from './memory-save-repository';
import {
  SaveCoordinator,
  type SaveBinding,
  type SaveHost,
  type SaveOutcome,
} from './save-coordinator';
import { migrateEnvelope } from './save-migrations';
import { sameData } from '../core/data-equality';

function sortedMembers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedMembers);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, child]) => [key, sortedMembers(child)]),
    );
  return value;
}

const still = { x: 0, z: 0, sprint: false };
const owned: { dispose(): void }[] = [];
afterEach(() => {
  for (const item of owned.splice(0)) item.dispose();
  vi.restoreAllMocks();
});

function simulation(work = false, definition = worldFixture()): Simulation {
  const initial = new Simulation(definition, { contentVersion: OPENING_CONTENT.version });
  owned.push(initial);
  if (!work) return initial;
  const snapshot = initial.capture(),
    player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  for (const technology of OPENING_TECHNOLOGIES)
    snapshot.resources.research[technology.id] = {
      consumed: Object.fromEntries(technology.costs.map((cost) => [cost.item, cost.quantity])),
      work: technology.seconds,
      unlocked: true,
    };
  player.inventory!.slots[0] = { item: 'scrap', quantity: 80 };
  player.opening!.minifab.owned = true;
  const next = new Simulation(snapshot.definition, { snapshot });
  owned.push(next);
  next.step(still, [
    { type: 'minifab', recipe: 'mechanical-part', quantity: 2 },
    { type: 'handcraft-ui', visible: true },
    { type: 'craft', recipe: 'metal-plate', quantity: 3 },
  ]);
  return next;
}

function envelope(sim: Simulation, runId = 'run-a', token = 'token-a'): SaveSnapshot {
  return saveFixture(sim.capture(), runId, token, '2026-11-08T00:00:00.000Z');
}

const opened = (save: SaveSnapshot, definition = worldFixture()): SimulationSnapshot =>
  openedWorld(save, definition);

const jsonFile = (value: unknown): Blob => new Blob([JSON.stringify(value)]);

test('JSON member order does not affect machine, deposit, physical-body or committed-job validation and continuation', () => {
  const original = simulation(true, {
    ...worldFixture(),
    bodies: [
      {
        id: 'crate',
        motion: 'dynamic',
        mass: 1,
        rotation: 0,
        position: { x: 7, y: 1, z: 7 },
        collision: { shape: 'box', width: 1, depth: 1, height: 1 },
      },
    ],
  });
  original.clearInput();
  const seed = original.capture();
  const player = seed.entities.find((entity) => entity.kind === 'player')!;
  player.inventory!.slots[1] = { item: 'solar-panel', quantity: 1 };
  const placed = new Simulation(seed.definition, { snapshot: seed });
  owned.push(placed);
  assert(
    placed.step(still, [
      {
        type: 'factory-place',
        equipment: 'solar-panel',
        cell: { column: 8, row: 12 },
        rotation: 0,
      },
    ]).commandResults[0].accepted,
  );
  assert(
    placed
      .step(still, [
        { type: 'handcraft-ui', visible: true },
        { type: 'craft', recipe: 'metal-plate', quantity: 3 },
      ])
      .commandResults.every((result) => result.accepted),
  );
  const captured = placed.capture();
  const save = decodeSave(sortedMembers(objectSaveFixture(captured)));
  const reordered = opened(save, captured.definition);
  assert(sameData(captured.entities, reordered.entities));
  assert(sameData(captured.resources, reordered.resources));
  const restored = new Simulation(captured.definition, {
    snapshot: preparePlayerSave(reordered),
  });
  owned.push(restored);
  for (let step = 0; step < 20; step++) {
    placed.step(still);
    restored.step(still);
  }
  assert(sameData(placed.capture(), restored.capture()));
  const changed = structuredClone(reordered);
  changed.entities.find((entity) => entity.building)!.building!.footprint.width += 1;
  assert.throws(() => preparePlayerSave(changed), /footprint/);
  assert(
    !sameData(
      [
        { item: 'scrap', quantity: 1 },
        { item: 'wire', quantity: 1 },
      ],
      [
        { item: 'wire', quantity: 1 },
        { item: 'scrap', quantity: 1 },
      ],
    ),
  );
});

test('restored pause and full resync remain clean, but steps, pending commands and actual handcraft refunds are dirty', async () => {
  const source = simulation(true);
  const repository = new MemorySaveRepository();
  let session = new GameSession(source.definition, {
    portFactory: () => new InlineSimulationPort(),
  });
  let serial = 0;

  const binding = (): SaveBinding => ({
    runId: 'run-a',
    generation: session.generation,
    version: session.stateRevision,
    pending: session.hasPendingInput,
  });

  const coordinator = new SaveCoordinator(
    repository,
    {
      binding,
      hold: () => session.hold(),
      capture: async () => {
        const { packed } = await session.save();
        return { boundary: binding(), packed };
      },
      validate: async () => undefined,
      replace: async (save) => {
        session.dispose();
        session = new GameSession(source.definition, {
          portFactory: () => new InlineSimulationPort(),
          saved: save?.world,
        });
        await session.ready;
      },
    },
    async () => true,
    () => `dirty-${++serial}`,
    () => '2026-11-10T00:00:00.000Z',
  );
  try {
    await session.ready;
    const work = envelope(source, 'run-a', 'work-revision');
    await repository.save(work, null);
    await coordinator.refresh();
    const outcomes: SaveOutcome[] = [];
    coordinator.outcomes$.subscribe((outcome) => outcomes.push(outcome));
    await coordinator.load(work.token, 'continue');
    await coordinator.load('missing');
    assert.deepEqual(
      outcomes.map((outcome) =>
        outcome.kind === 'failed' ? outcome.phase : [outcome.kind, outcome.start],
      ),
      [['opening', 'continue'], ['started', 'continue'], ['opening', 'load'], 'loading'],
    );
    await coordinator.load(work.token);
    assert.equal(coordinator.dirty, false);
    session.setPaused(true);
    await session.resynchronize();
    assert.equal(coordinator.dirty, false);
    session.setPaused(false);
    assert.equal(coordinator.dirty, false);
    session.advance(0.05);
    assert.equal(coordinator.dirty, true);
    await coordinator.save();
    assert.equal(coordinator.dirty, false);
    session.clearInput(); // Refunding the invested unit is a real durable mutation without a tick.
    assert.equal(coordinator.dirty, true);
    await coordinator.save();
    assert.equal(coordinator.dirty, false);
    session.enqueue({ type: 'research', enabled: false });
    assert.equal(coordinator.dirty, true);
  } finally {
    coordinator.dispose();
    session.dispose();
  }
});

test('adjusted research loads report removed entries, stay dirty and preserve immutable revision provenance', async () => {
  const h = harness(),
    original = simulation().capture();
  const player = original.entities.find((entity) => entity.kind === 'player')!;
  player.opening!.fieldEnabled = false;
  player.opening!.researchQueue = ['material-recovery', 'improvised-tools'];
  original.resources.extractionTotals['scrap'] = 100;
  original.resources.research['improvised-tools'] = {
    consumed: { scrap: 2 },
    work: 3.5,
    unlocked: false,
  };
  const save = saveFixture(original, 'old-run', 'old-token', '2026-11-08T00:00:00.000Z');
  await h.repository.save(save, null);
  await h.coordinator.refresh();
  await h.coordinator.load(save.token);
  assert.deepEqual(h.coordinator.status.removedResearch, ['material-recovery']);
  assert.equal(h.coordinator.dirty, true);
  assert.deepEqual(await h.repository.load(save.token), save);
  assert.deepEqual(h.current().view.opening!.state.researchQueue, ['improvised-tools']);
  assert.deepEqual(
    h.current().view.opening!.ledgers['improvised-tools'],
    original.resources.research['improvised-tools'],
  );
  await h.coordinator.save();
  assert.equal(h.coordinator.dirty, false);
  const saved = await h.repository.load();
  assert.equal(saved!.recoveredFrom, save.token);
  assert.deepEqual(
    opened(saved!).entities.find((entity) => entity.kind === 'player')!.opening!.researchQueue,
    ['improvised-tools'],
  );
});

function harness(repository = new MemorySaveRepository(), approve = true) {
  let sim = simulation(true),
    generation = 1,
    version = 1,
    runId = 'run-a',
    holds = 0;
  const confirm = vi.fn(async () => approve);
  const host: SaveHost = {
    binding: (): SaveBinding => ({ runId, generation, version, pending: false }),
    hold: () => {
      holds++;
      return () => {
        holds--;
      };
    },
    capture: async () => ({
      boundary: { runId, generation, version, pending: false },
      packed: Promise.resolve({ world: packWorld(sim.capture()) }),
    }),
    validate: async (save) => {
      const candidate = new Simulation(sim.definition, {
        snapshot: preparePlayerSave(opened(save, sim.definition)),
      });
      candidate.dispose();
    },
    replace: async (save) => {
      const world = save ? opened(save, sim.definition) : undefined;
      const snapshot = world && preparePlayerSave(world);
      const candidate = new Simulation(sim.definition, { snapshot });
      owned.push(candidate);
      sim = candidate;
      generation++;
      version = 1;
      runId = save?.runId ?? 'run-new';
      const original =
        world?.entities.find((entity) => entity.kind === 'player')!.opening!.researchQueue ?? [];
      return {
        removedResearch: original.filter(
          (id) => !sim.view.opening!.state.researchQueue.includes(id),
        ),
      };
    },
  };
  let serial = 0;
  const coordinator = new SaveCoordinator(
    repository,
    host,
    confirm,
    () => `token-${++serial}`,
    () => '2026-11-08T00:00:00.000Z',
  );
  owned.push(coordinator);
  return {
    coordinator,
    repository,
    confirm,
    host,
    current: () => sim,
    tick: () => {
      sim.step(still);
      version++;
    },
    holds: () => holds,
  };
}

test('durable codec preserves active handcraft/precursor work and native continuation without aliasing', () => {
  const original = simulation(true),
    save = envelope(original);
  const detached = structuredClone(save);
  const restored = new Simulation(original.definition, {
    snapshot: preparePlayerSave(opened(decodeSave(save))),
  });
  owned.push(restored);
  for (let i = 0; i < 160; i++) {
    original.step(still);
    restored.step(still);
  }
  assert.deepEqual(restored.capture(), original.capture());
  assert.deepEqual(save, detached);
  assert.equal(restored.view.productionTotals['plate'], 3);
  restored.clearInput();
  restored.clearInput();
  assert.equal(restored.view.opening!.state.handcraft, null);
});

test('player restore resets intent/UI suspension but retains invested research, charge, rate budget and physics', () => {
  const source = simulation(true),
    saved = savedCopy(source.capture());
  const player = saved.entities.find((entity) => entity.kind === 'player')!;
  player.opening!.handcraftSuspended = true;
  player.opening!.minifab.charge = 12.5;
  player.opening!.minifab.windBudget = 0;
  player.opening!.salvage = { target: 'scrap', remaining: 1 };
  player.transform!.moving = true;
  const normalized = preparePlayerSave(saved),
    next = normalized.entities.find((entity) => entity.kind === 'player')!;
  assert.equal(next.opening!.handcraftSuspended, false);
  assert.equal(next.opening!.handcraftVisible, true);
  assert.equal(next.opening!.salvage, null);
  assert.equal(next.transform!.moving, false);
  assert.deepEqual(normalized.physics, saved.physics);
  assert.deepEqual(normalized.resources, saved.resources);
  assert.equal(next.opening!.minifab.charge, 12.5);
  assert.equal(next.opening!.minifab.windBudget, 0);
});

test('falling, stacked and moving bodies go on after a load as they would have without it', () => {
  const definition = worldFixture();
  const source = new Simulation({
    ...definition,
    bodies: [
      {
        id: 'crate',
        motion: 'dynamic',
        mass: 2,
        rotation: 0,
        position: { x: -6, y: 3, z: -6 },
        collision: { shape: 'box', width: 1, height: 1, depth: 1 },
      },
      {
        id: 'mover',
        motion: 'kinematic',
        mass: 50,
        rotation: 0,
        position: { x: -6, y: 0.5, z: -6 },
        collision: { shape: 'box', width: 2, height: 1, depth: 2 },
        travel: { axis: 'x', distance: 4, periodTicks: 60 },
      },
    ],
  });
  owned.push(source);
  for (let i = 0; i < 13; i++) source.step(still);
  const restored = new Simulation(source.definition, {
    snapshot: preparePlayerSave(savedCopy(source.capture())),
  });
  owned.push(restored);
  for (let i = 0; i < 400; i++) {
    source.step(still);
    restored.step(still);
    assertContinues(restored, source, `step ${i}`);
  }
});

test('a saved research material wait and ground pickup continue without repayment or extraction credit', () => {
  const initial = simulation(),
    snapshot = initial.capture(),
    player = snapshot.entities.find((e) => e.kind === 'player')!;
  snapshot.resources.research['improvised-tools'] = {
    consumed: { scrap: 2 },
    work: 3,
    unlocked: false,
  };
  player.opening!.researchQueue = ['improvised-tools'];
  snapshot.resources.extractionTotals['scrap'] = 4;
  player.opening!.fieldEnabled = true;
  snapshot.entities.push({
    id: 'pile:1',
    kind: 'pile',
    transform: structuredClone(player.transform!),
    pile: { item: 'scrap', quantity: 2 },
  });
  snapshot.resources.nextEntityId = 2;
  const source = new Simulation(snapshot.definition, { snapshot });
  owned.push(source);
  for (let i = 0; i < 50; i++) source.step(still);
  assert.equal(source.capture().resources.research['improvised-tools'].work, 3);
  const restored = new Simulation(source.definition, {
    snapshot: preparePlayerSave(savedCopy(source.capture())),
  });
  owned.push(restored);
  for (const sim of [source, restored]) {
    sim.step(still, [{ type: 'pickup', target: 'pile:1' }]);
    for (let i = 0; i < 100; i++) sim.step(still);
  }
  assert.deepEqual(restored.capture(), source.capture());
  assert(restored.view.research.includes('improvised-tools'));
  assert.deepEqual(restored.capture().resources.extractionTotals, { scrap: 4 });
  assert.equal(restored.view.inventory['scrap'] ?? 0, 0);
});

test('canceling a restored unfinished unit refunds its exact inputs only once and retains history', () => {
  const source = simulation(true);
  const restored = new Simulation(source.definition, {
    snapshot: preparePlayerSave(savedCopy(source.capture())),
  });
  owned.push(restored);
  const inputs = restored.view.inventory['scrap'] ?? 0,
    history = restored.view.productionTotals;
  restored.clearInput();
  restored.clearInput();
  assert.equal(restored.view.inventory['scrap'], inputs + 2);
  assert.equal(restored.view.opening!.state.handcraft, null);
  assert.deepEqual(restored.view.productionTotals, history);
});

test('fresh player sessions exclude queued commands and load pause/resume does not refund saved handcraft', async () => {
  const session = new GameSession(worldFixture(), {
    portFactory: () => new InlineSimulationPort(),
    saved: envelope(simulation(true)).world,
  });
  owned.push(session);
  await session.ready;
  session.pause();
  await session.settled();
  assert(session.view.opening!.state.handcraft);
  session.pause(false);
  session.advance(0.05);
  await session.settled();
  const before = (await session.capture()).world;
  const release = session.hold();
  session.pause();
  session.clearInput();
  session.advance(20);
  await session.settled();
  assert.deepEqual((await session.capture()).world, before);
  release();
  session.enqueue({ type: 'handcraft-ui', visible: false });
  const capture = await session.capture();
  assert.equal(capture.pending.length, 1);
  const playerLoad = new GameSession(capture.world.definition, {
    portFactory: () => new InlineSimulationPort(),
    saved: (await (await session.save()).packed).world,
  });
  owned.push(playerLoad);
  await playerLoad.ready;
  playerLoad.advance(0.05);
  await playerLoad.settled();
  assert(playerLoad.view.opening!.state.handcraft);
  assert.equal((await playerLoad.capture()).ledger.accepted, 0);
});

test('malformed durable versions, cycles, numbers and cross-field state are rejected', () => {
  const captured = simulation(true).capture();
  const save = saveFixture(captured);

  const player = (world: SimulationSnapshot) => world.entities.find((e) => e.kind === 'player')!;

  for (const damaged of [
    { ...save, world: { ...save.world, physicsVersion: 'future' } },
    { ...save, world: { ...save.world, version: 6 } },
    { ...save, world: { ...save.world, tick: save.tick + 1 } },
    { ...save, world: { ...save.world, mapKey: 'another-map' } },
    { ...save, world: { ...save.world, player: [1, 2, 3] } },
    { ...save, world: { ...save.world, resources: new Uint8Array() } },
    { ...save, world: { ...save.world, regions: [{ column: 0, row: 0, entities: 1 }] } },
    { ...save, world: { ...save.world, extra: true } },
    { ...save, extra: true },
  ])
    assert.throws(() => decodeSave(damaged));
  const object = objectSaveFixture(captured);
  const infinite = structuredClone(object);
  infinite.world.entities[0].transform!.position.x = Infinity;
  assert.throws(() => decodeSave(infinite), /nonfinite/);
  const cyclic: Record<string, unknown> = { ...object };
  cyclic['self'] = cyclic;
  assert.throws(() => decodeSave(cyclic), /acyclic/);
  for (const change of [
    (world: SimulationSnapshot) => {
      world.resources.research['improvised-tools'].consumed['scrap'] = 999;
    },
    (world: SimulationSnapshot) => {
      player(world).opening!.handcraft!.id = world.resources.playerId;
    },
    (world: SimulationSnapshot) => {
      player(world).equipment!.tool = 'scrap';
    },
    (world: SimulationSnapshot) => {
      player(world).transform!.position.x = 10000;
    },
  ]) {
    const copy = structuredClone(captured);
    change(copy);
    assert.throws(() => preparePlayerSave(savedCopy(copy)));
  }
  const damaged = structuredClone(captured);
  damaged.physics = { ...nativePhysics(damaged), bytes: Uint8Array.of(1, 2, 3) };
  assert.throws(
    () => new Simulation(damaged.definition, { snapshot: preparePlayerSave(savedCopy(damaged)) }),
  );
});

test('committed save status belongs to the captured boundary, not later progress during a write', async () => {
  const h = harness();
  let finish!: () => void, entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const writing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const save = h.repository.save.bind(h.repository);
  vi.spyOn(h.repository, 'save').mockImplementation(async (...args) => {
    entered();
    await gate;
    return save(...args);
  });
  const operation = h.coordinator.save();
  await writing;
  h.tick();
  finish();
  await operation;
  assert(h.coordinator.dirty);
  assert.equal(h.coordinator.status.message, 'Game saved.');
  assert.equal((await h.repository.load())!.tick, h.current().tick - 1);
  await h.coordinator.save();
  assert.equal(h.coordinator.dirty, false);
});

test('play and even the end of the session can go on while a copy is packed', async () => {
  const h = harness();
  const capture = h.host.capture;

  /** Start a save and hold it after the copy, before it is packed. */
  const packing = async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const copied = new Promise<void>((resolve) => {
      vi.spyOn(h.host, 'capture').mockImplementationOnce(async () => {
        const { boundary, packed } = await capture();
        resolve();
        return { boundary, packed: gate.then(() => packed) };
      });
    });
    const operation = h.coordinator.save();
    await copied;
    return { operation, finish };
  };

  h.coordinator.name = 'At the copy';
  const first = await packing();
  const { tick } = h.current();
  h.tick();
  h.coordinator.name = 'Later';
  first.finish();
  await first.operation;
  const saved = (await h.repository.load())!;
  assert.deepEqual([saved.tick, saved.name], [tick, 'At the copy']);
  assert(h.coordinator.dirty, 'The step after the copy is not saved');

  const second = await packing();
  await h.host.replace(null);
  second.finish();
  await second.operation;
  assert.equal((await h.repository.load())!.tick, tick + 1);
  assert(h.coordinator.dirty, 'The new game is not saved');
  assert.match(h.coordinator.status.message, /Previous game saved/);
});

test('failed candidate/read/write keeps current handcraft and last committed save; all guards release', async () => {
  const h = harness();
  await h.coordinator.save();
  const good = await h.repository.load(),
    before = h.current().capture();
  vi.spyOn(h.repository, 'save').mockRejectedValueOnce(new Error('Quota exceeded.'));
  h.tick();
  await h.coordinator.save();
  assert.equal(h.coordinator.status.phase, 'error');
  assert.deepEqual(await h.repository.load(), good);
  vi.spyOn(h.repository, 'load').mockImplementationOnce(async () => {
    const world = structuredClone(opened(good!));
    world.physics = { ...nativePhysics(world), bytes: Uint8Array.of(1) };
    return { ...good!, world: packWorld(world) };
  });
  const active = h.current().capture();
  await h.coordinator.load();
  assert.equal(h.coordinator.status.phase, 'error');
  assert.deepEqual(h.current().capture(), active);
  assert(h.current().view.opening!.state.handcraft);
  assert.equal(h.holds(), 0);
  assert.equal(before.resources.tick + 1, active.resources.tick);
});

test('a full browser storage is explained in plain words, whichever way the browser reports it', async () => {
  const full = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  const aborted = Object.assign(new Error('Transaction aborted'), {
    name: 'AbortError',
    inner: full,
  });
  for (const error of [full, aborted]) {
    const h = harness();
    vi.spyOn(h.repository, 'save').mockRejectedValueOnce(error);
    await h.coordinator.save();
    assert.equal(h.coordinator.status.phase, 'error');
    assert.equal(
      h.coordinator.status.message,
      'Browser storage is full, so this save was not kept. Delete saves you no longer need, or download a backup.',
    );
  }
});

test('stale queued save cannot overwrite the slot after New Game, and New Game retains the old slot', async () => {
  const h = harness();
  await h.coordinator.save();
  const old = await h.repository.load();
  const next = h.coordinator.newGame(),
    stale = h.coordinator.save();
  await Promise.all([next, stale]);
  assert.equal(h.host.binding()!.runId, 'run-new');
  assert.deepEqual(await h.repository.load(), old);
  assert.match(h.coordinator.status.message, /earlier game session/);
  assert(h.coordinator.dirty);
  assert.equal(h.holds(), 0);
});

test('confirmation cancel preserves unsaved world; different named runs never overwrite each other', async () => {
  const h = harness(new MemorySaveRepository(), false);
  await h.coordinator.save();
  h.tick();
  const active = h.current().capture();
  await h.coordinator.newGame();
  assert.deepEqual(h.current().capture(), active);
  assert(h.coordinator.dirty);
  await h.coordinator.delete();
  assert(await h.repository.load());
  assert.equal(h.confirm.mock.calls.length, 2);
  const newer = envelope(h.current(), 'other-run', 'other-token');
  await h.repository.save(newer, null);
  await h.coordinator.save();
  assert.equal((await h.repository.load(newer.token))!.runId, 'other-run');
  assert.equal(h.confirm.mock.calls.length, 2);
  await assert.rejects(h.repository.save(newer, 'obsolete'), SaveConflictError);
});

test('disposal suppresses queued operations and late results without rebinding a new session', async () => {
  const h = harness();
  h.coordinator.dispose();
  await h.coordinator.save();
  assert.equal(h.coordinator.status.phase, 'checking');
});

test('an already detached late write stays bound to the old run without marking a replacement saved', async () => {
  const h = harness();
  let finish!: () => void, entered!: () => void;
  const gate = new Promise<void>((resolve) => {
      finish = resolve;
    }),
    writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
  const save = h.repository.save.bind(h.repository);
  vi.spyOn(h.repository, 'save').mockImplementation(async (...args) => {
    entered();
    await gate;
    return save(...args);
  });
  const operation = h.coordinator.save();
  await writing;
  await h.host.replace(null);
  finish();
  await operation;
  assert.equal((await h.repository.load())!.runId, 'run-a');
  assert.equal(h.host.binding()!.runId, 'run-new');
  assert(h.coordinator.dirty);
  assert.match(h.coordinator.status.message, /Previous game saved/);
});

test('read/delete failures and an externally removed slot preserve the active job and report the real slot state', async () => {
  const h = harness();
  await h.coordinator.save();
  const saved = await h.repository.load(),
    active = h.current().capture();
  vi.spyOn(h.repository, 'load').mockRejectedValueOnce(new Error('Read failed.'));
  await h.coordinator.load();
  assert.equal(h.coordinator.status.message, 'Read failed.');
  assert.deepEqual(h.current().capture(), active);
  vi.spyOn(h.repository, 'delete').mockRejectedValueOnce(new Error('Delete transaction aborted.'));
  await h.coordinator.delete();
  assert.equal(h.coordinator.status.message, 'Delete transaction aborted.');
  assert.deepEqual(await h.repository.load(), saved);
  await h.repository.delete(saved!.token);
  await h.coordinator.load();
  assert.equal(h.coordinator.status.slot, null);
  assert(h.coordinator.dirty);
  assert.match(h.coordinator.status.message, /no longer available/);
  assert.deepEqual(h.current().capture(), active);
  assert.equal(h.holds(), 0);
});

test('observing a cross-tab run commit invalidates the saved marker and blocks obsolete captures', async () => {
  const h = harness(new MemorySaveRepository(), false);
  await h.coordinator.save();
  assert.equal(h.coordinator.dirty, false);
  const old = (await h.repository.load())!;
  await h.repository.save(
    {
      ...envelope(h.current(), old.runId, 'another-token'),
      sequence: old.sequence + 1,
      previousToken: old.token,
    },
    old.token,
  );
  const active = h.current().capture();
  await h.coordinator.save();
  assert(h.coordinator.dirty);
  assert.match(h.coordinator.status.message, /another tab/);
  assert.equal((await h.repository.load())!.token, 'another-token');
  assert.deepEqual(h.current().capture(), active);
});

test('first autosave needs no manual checkpoint and histories independently retain five autosaves and three manual revisions', async () => {
  const h = harness();
  h.coordinator.name = 'Waterworks';
  h.coordinator.advanceActive(119);
  await h.coordinator.refresh();
  assert.equal((await h.repository.list()).length, 0);
  h.coordinator.advanceActive(1);
  await h.coordinator.refresh();
  await h.coordinator.settled();
  assert.equal((await h.repository.load())!.kind, 'auto');
  for (let n = 0; n < 9; n++) {
    h.tick();
    await h.coordinator.save();
    h.tick();
    h.coordinator.advanceActive(120);
    await h.coordinator.refresh();
    await h.coordinator.settled();
  }
  const revisions = await h.repository.list();
  assert.equal(revisions.filter((r) => r.kind === 'manual').length, 3);
  assert.equal(revisions.filter((r) => r.kind === 'auto').length, 5);
  assert(revisions.every((r) => r.name === 'Waterworks'));
  const tokens = revisions.map((r) => r.token);
  h.coordinator.advanceActive(120);
  await h.coordinator.refresh();
  await h.coordinator.settled();
  assert.deepEqual(
    (await h.repository.list()).map((r) => r.token),
    tokens,
  );
});

test('visibility checkpoints share the autosave queue and leave manual revisions intact', async () => {
  const h = harness();
  await h.coordinator.save();
  const manual = (await h.repository.load())!;
  h.tick();
  h.coordinator.advanceActive(1);
  await Promise.all([h.coordinator.autosaveOnHide(), h.coordinator.autosaveOnHide()]);
  const auto = (await h.repository.load())!;
  assert.equal(auto.kind, 'auto');
  assert.equal(auto.world.tick, h.current().capture().resources.tick);
  assert.equal(auto.previousToken, manual.token);
  assert.equal(h.coordinator.dirty, false);
  await h.coordinator.autosaveOnHide();
  assert.equal((await h.repository.list()).length, 2);
  assert.deepEqual(await h.repository.load(manual.token), manual);
});

test('recovery inspects without writing then appends from the latest head with the selected source recorded', async () => {
  const h = harness();
  await h.coordinator.save();
  const first = (await h.repository.load())!;
  h.tick();
  await h.coordinator.save();
  const newest = (await h.repository.load())!;
  h.coordinator.select(first.token);
  assert.equal((await h.repository.list()).length, 2);
  await h.coordinator.load();
  assert.deepEqual(await h.repository.load(first.token), first);
  assert.equal((await h.repository.list()).length, 2);
  h.tick();
  await h.coordinator.save();
  const recovered = (await h.repository.load())!;
  assert.equal(recovered.previousToken, newest.token);
  assert.equal(recovered.recoveredFrom, first.token);
  assert.equal(recovered.sequence, newest.sequence + 1);
  assert.deepEqual(await h.repository.load(newest.token), newest);
});

test('deleting the revision currently represented by a paused recovered session clears its saved marker', async () => {
  const h = harness();
  await h.coordinator.save();
  const first = (await h.repository.load())!;
  h.tick();
  await h.coordinator.save();
  await h.coordinator.load(first.token);
  assert.equal(h.coordinator.dirty, false);
  await h.coordinator.delete('revision');
  assert(h.coordinator.dirty);
  assert.equal((await h.repository.list()).length, 1);
});

test('automatic requests coalesce behind a slow write and New Game cancels them before capture', async () => {
  const h = harness();
  let finish!: () => void, entered!: () => void;
  const gate = new Promise<void>((r) => {
    finish = r;
  });
  const writing = new Promise<void>((r) => {
    entered = r;
  });
  const write = h.repository.save.bind(h.repository);
  vi.spyOn(h.repository, 'save').mockImplementationOnce(async (...args) => {
    entered();
    await gate;
    await write(...args);
  });
  const capture = vi.spyOn(h.host, 'capture');
  const saving = h.coordinator.save();
  await writing;
  for (let n = 0; n < 10; n++) {
    h.tick();
    h.coordinator.advanceActive(120);
  }
  const replacing = h.coordinator.newGame();
  finish();
  await Promise.all([saving, replacing]);
  assert.equal(capture.mock.calls.length, 1);
  assert.equal((await h.repository.list()).length, 1);
  assert.equal(h.host.binding()!.runId, 'run-new');
  h.coordinator.advanceActive(120);
  await h.coordinator.refresh();
  await h.coordinator.settled();
  assert.equal(new Set((await h.repository.list()).map((m) => m.runId)).size, 2);
});

test('backup inspection and repeated imports preserve play, create distinct runs and retain exact native state', async () => {
  const h = harness();
  await h.coordinator.save();
  const source = (await h.repository.load())!,
    active = h.current().capture();
  const { data: backup, filename } = (await h.coordinator.backup(source.token))!;
  assert.match(filename, /^scrapworks-Untitled-run-manual-.*\.scrapworks$/);
  assert.deepEqual(decodeSave(await readBackup(backup)), source);
  const replace = vi.spyOn(h.host, 'replace');
  await h.coordinator.inspect(backup);
  assert.equal((await h.repository.list()).length, 1);
  assert.equal(replace.mock.calls.length, 0);
  await h.coordinator.import('Imported waterworks');
  const first = h.coordinator.status.slot!;
  await h.coordinator.inspect(backup);
  await h.coordinator.import('Second copy');
  const second = h.coordinator.status.slot!;
  assert.notEqual(first.runId, second.runId);
  assert.notEqual(source.runId, first.runId);
  assert.deepEqual(h.current().capture(), active);
  const imported = (await h.repository.load(second.token))!;
  assert.deepEqual(imported.origin, { runId: source.runId, token: source.token });
  assert.deepEqual(imported.world, source.world);
  h.tick();
  h.coordinator.advanceActive(120);
  await h.coordinator.settled();
  assert.equal(h.coordinator.status.slot!.token, second.token);
  await h.coordinator.load(second.token);
  assert.equal(h.host.binding()!.runId, second.runId);
});

test('invalid backups clear the previous inspection and preserve active state and all committed revisions', async () => {
  const h = harness();
  await h.coordinator.save();
  const saved = (await h.repository.load())!,
    active = h.current().capture();
  const { data } = await createBackup(saved);
  const bytes = new Uint8Array(await data.arrayBuffer());
  const flipped = bytes.slice();
  flipped[flipped.length >> 1] ^= 0xff;
  const broken = opened(saved);
  await h.coordinator.inspect(data);
  assert(h.coordinator.status.inspected);
  for (const bad of [
    new Blob(['{']),
    new Blob([bytes.slice(0, -20)]),
    new Blob([flipped]),
    (await createBackup({ ...saved, schema: 999 } as unknown as SaveSnapshot)).data,
    jsonFile({ ...objectSaveFixture(broken), schema: 1 }),
    (
      await createBackup({
        ...saved,
        world: packWorld({
          ...broken,
          physics: { ...nativePhysics(broken), bytes: Uint8Array.of(1) },
        }),
      })
    ).data,
  ]) {
    await h.coordinator.inspect(bad);
    assert.equal(h.coordinator.status.phase, 'error');
    assert.equal(h.coordinator.status.inspected, null);
    await h.coordinator.import('Invalid');
    assert.deepEqual(await h.repository.load(), saved);
    assert.deepEqual(h.current().capture(), active);
  }
});

test('emergency backups work with denied storage without marking current progress committed', async () => {
  const h = harness();
  h.coordinator.name = '   ';
  vi.spyOn(h.repository, 'list').mockRejectedValue(new Error('Storage denied'));
  await h.coordinator.refresh();
  const before = h.current().capture();
  const backup = await h.coordinator.backup();
  assert(backup);
  const { entities, resources } = opened(decodeSave(await readBackup(backup.data)));
  assert.deepEqual(
    { entities, resources },
    { entities: before.entities, resources: before.resources },
  );
  assert.deepEqual(h.current().capture(), before);
  assert(h.coordinator.dirty);
  assert.equal(h.coordinator.status.slot, null);
  await h.coordinator.newGame();
  assert.equal(h.host.binding()!.runId, 'run-new');
  assert.equal(h.coordinator.status.message, 'New game started.');
});

test('a conflict while deleting another run does not block saving the active run', async () => {
  const h = harness();
  await h.coordinator.save();
  const other = envelope(h.current(), 'other-run', 'other-1');
  await h.repository.save(other, null);
  await h.coordinator.refresh();
  h.coordinator.select(other.token);
  await h.repository.save(
    { ...other, token: 'other-2', sequence: 2, previousToken: other.token },
    other.token,
  );
  await h.coordinator.delete();
  assert.equal(h.coordinator.status.phase, 'error');
  h.tick();
  await h.coordinator.save();
  assert.equal(h.coordinator.status.message, 'Game saved.');
});

test('candidate staging and world replacement cannot schedule a stale-session autosave', async () => {
  const h = harness();
  await h.coordinator.save();
  h.tick();
  const replace = h.host.replace.bind(h.host);
  vi.spyOn(h.host, 'replace').mockImplementationOnce(async (save) => {
    h.coordinator.advanceActive(10000);
    await h.coordinator.autosaveOnHide();
    await replace(save);
  });
  await h.coordinator.load();
  await h.coordinator.settled();
  assert.equal(h.coordinator.status.message, 'Game loaded.');
  assert.equal((await h.repository.list()).length, 1);
});

test('deleting an active run does not recreate it automatically until a deliberate manual save', async () => {
  const h = harness();
  await h.coordinator.save();
  await h.coordinator.delete();
  h.tick();
  h.coordinator.advanceActive(120);
  await h.coordinator.autosaveOnHide();
  await h.coordinator.refresh();
  assert.equal((await h.repository.list()).length, 0);
  await h.coordinator.save();
  assert.equal((await h.repository.load())!.sequence, 1);
});

test('synthetic migration contracts are sequential, detached and never promise pre-M9 compatibility', () => {
  const source = { schema: 2, work: 5 };
  const migrated = migrateEnvelope(source, 2, 4, [
    { from: 2, to: 3, migrate: (value) => ({ ...(value as object), schema: 3, marker: true }) },
    { from: 3, to: 4, migrate: (value) => ({ ...(value as object), schema: 4 }) },
  ]);
  assert.deepEqual(migrated, { schema: 4, work: 5, marker: true });
  assert.deepEqual(source, { schema: 2, work: 5 });
  assert.throws(() => migrateEnvelope(source, 2, 4, []), /sequential/);
  assert.throws(
    () => migrateEnvelope(source, 2, 3, [{ from: 2, to: 3, migrate: () => ({ schema: 9 }) }]),
    /invalid version/,
  );
  assert.throws(() => migrateEnvelope({ schema: 1 }), /pre-M9/);
  assert.throws(() => migrateEnvelope({ schema: 999 }), /newer unsupported/);
});

test('a save from before the binary format loads, exports unchanged and is saved again as binary', async () => {
  const source = simulation(true);
  const older = objectSaveFixture(source.capture(), 'old-run', 'old-token');
  const h = harness(new MemorySaveRepository([older]));
  await h.coordinator.refresh();
  assert.equal(h.coordinator.status.revisions[0].schema, 2);
  const backup = (await h.coordinator.backup(older.token))!;
  assert.match(backup.filename, /\.json$/);
  assert.deepEqual(JSON.parse(await backup.data.text()), JSON.parse(JSON.stringify(older)));
  await h.coordinator.load(older.token);
  assert.equal(h.coordinator.status.message, 'Game loaded.');
  assert.deepEqual(h.current().capture(), source.capture());
  h.tick();
  await h.coordinator.save();
  const next = (await h.repository.load())!;
  assert.equal(next.schema, 3);
  assert.equal(next.previousToken, older.token);
  await h.coordinator.inspect(backup.data);
  await h.coordinator.import('From an older backup');
  const imported = (await h.repository.load(h.coordinator.status.slot!.token))!;
  assert.deepEqual(imported.origin, { runId: older.runId, token: older.token });
  assert.deepEqual(
    imported.world,
    packWorld({ ...source.capture(), physics: nativePhysics(source.capture()) }),
  );
});

test('pre-grid revisions remain listed and export unchanged, with no candidate load or import', async () => {
  const older = objectSaveFixture(simulation(true).capture(), 'old-run', 'old-token');
  const stored = {
    ...older,
    contentVersion: 'restoration-1',
    world: { ...older.world, version: 3 as const, contentVersion: 'restoration-1' },
  };
  const h = harness(new MemorySaveRepository([stored]));
  await h.coordinator.refresh();
  assert(h.coordinator.status.revisions.some((revision) => revision.token === stored.token));
  const backup = (await h.coordinator.backup(stored.token))!;
  assert.deepEqual(JSON.parse(await backup.data.text()), JSON.parse(JSON.stringify(stored)));
  const before = h.current().capture();
  await h.coordinator.load(stored.token);
  assert.match(h.coordinator.status.message, /needs a New Game: .* 1 m construction grid/);
  await h.coordinator.inspect(jsonFile(stored));
  assert.match(h.coordinator.status.message, /needs a New Game: .* 1 m construction grid/);
  assert.equal(h.coordinator.status.inspected, null);
  assert.deepEqual(h.current().capture(), before);
  assert.throws(
    () => preparePlayerSave({ ...simulation().capture(), version: 3 }),
    /requires a new game/,
  );
});
