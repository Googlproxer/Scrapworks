import { savedCopy } from '../../tests/support/save-fixture.ts';
import { assertContinues } from '../../tests/support/loaded-world.ts';
import { MAX_ENTITIES, PRESENTATION_STRIDE } from '../contracts/simulation';
const { rebuildPhysics } = await import('../../tools/testing/rebuild-physics.ts');
import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { SessionEvent } from '../contracts/session-event.ts';
import type { SimulationPort } from '../session/port.ts';
import { authoredMapKey } from '../core/authored-map';
import { preparePlayerSave } from './player-save';
const { Simulation } = await import('./simulation.ts');
const { SimulationRuntime } = await import('../session/runtime.ts');
const { PresentationCache } = await import('../session/presentation-cache.ts');
const { GameSession } = await import('../session/game-session.ts');
const { InlineSimulationPort } = await import('../../tools/testing/inline-simulation-port.ts');
const { worldFixture } = await import('../../tests/support/world-fixture.ts');
const still = { x: 0, z: 0, sprint: false };

function session(port?: SimulationPort) {
  return new GameSession(worldFixture(), { portFactory: () => port ?? new InlineSimulationPort() });
}

test('every command outcome survives one publication, repeated rejection and pause cancellation', async () => {
  const s = session();
  const events: SessionEvent[] = [];
  s.events$.subscribe((event) => events.push(event));
  await s.ready;
  s.enqueue({ type: 'craft', recipe: 'metal-plate', quantity: 1 });
  s.enqueue({ type: 'handcraft-ui', visible: true });
  s.advance(0.05);
  s.flushCompleted();
  assert.deepEqual(
    events.map((e) => (e.event.kind === 'command-result' ? e.event.acknowledgement.result : null)),
    [
      { accepted: false, reason: 'locked' },
      { accepted: true, reason: null },
    ],
  );
  s.enqueue({ type: 'craft', recipe: 'metal-plate', quantity: 1 });
  s.advance(0.05);
  s.flushCompleted();
  assert.equal(events.length, 3);
  s.enqueue({ type: 'salvage', target: 'scrap' });
  s.setPaused(true);
  assert.equal(events.at(-1)!.event.kind, 'command-result');
  const event = events.at(-1)!.event;
  assert(event.kind === 'command-result' && event.acknowledgement.result === 'cancelled');
  assert.equal(new Set(events.map((event) => event.id)).size, events.length);
  s.dispose();
});

test('opening capture continues deterministically for 1000 steps and inspections are detached', () => {
  const a = new Simulation(worldFixture());
  a.step({ x: -0.5, z: 0.7, sprint: false });
  const b = new Simulation(worldFixture(), { snapshot: savedCopy(a.capture()) });
  for (let i = 0; i < 1000; i++) {
    const input = { x: (i % 3) - 1, z: ((i + 1) % 3) - 1, sprint: i % 5 === 0 };
    a.step(input);
    b.step(input);
  }
  assert.deepEqual(a.capture(), b.capture());
  const detached = structuredClone(a.inspect([a.playerId])[0]);
  Reflect.set(detached.entity.transform!.position, 'x', 123);
  assert.notEqual(a.view.player.position.x, 123);
  a.dispose();
  b.dispose();
});

test('native restoration accepts reordered authored keys and continues', () => {
  const original = new Simulation({
    ...worldFixture(),
    bodies: [
      {
        id: 'reorder-crate',
        position: { x: -5, y: 0.5, z: 5 },
        rotation: 0,
        collision: { shape: 'box', width: 1, height: 1, depth: 1 },
        motion: 'dynamic',
        mass: 2,
      },
    ],
  });
  try {
    original.step({ x: 0, z: 1, sprint: false });
    const saved = original.capture();

    const reverseKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reverseKeys);
      if (value && typeof value === 'object')
        return Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([key, child]) => [key, reverseKeys(child)]),
        );
      return value;
    };

    const reordered = reverseKeys(saved.definition) as typeof saved.definition;
    assert.notEqual(JSON.stringify(reordered), JSON.stringify(saved.definition));
    assert.equal(authoredMapKey(reordered), authoredMapKey(saved.definition));
    const restored = new Simulation(reordered, { snapshot: saved });
    try {
      for (let i = 0; i < 20; i++) {
        const input = { x: i % 2, z: 1, sprint: false };
        original.step(input);
        restored.step(input);
      }
      assertContinues(restored, original, 'after 20 steps');
      const continued = preparePlayerSave(restored.capture()),
        reloaded = new Simulation(reordered, { snapshot: continued });
      try {
        assert.deepEqual(reloaded.capture(), continued);
      } finally {
        reloaded.dispose();
      }
    } finally {
      restored.dispose();
    }
    const changed = structuredClone(reordered);
    changed.terrain[0] = 'grass';
    assert.throws(() => new Simulation(changed, { snapshot: saved }), /map has changed/);
  } finally {
    original.dispose();
  }
});

test('invalid overflow directions are rejected before worker state or command ledgers change', () => {
  const runtime = new SimulationRuntime();
  const envelope = { protocol: 2, generation: 1, revision: 0 };
  try {
    assert(
      runtime.handle({ ...envelope, id: 1, operation: 'initialize', definition: worldFixture() })
        .ok,
    );
    const before = runtime.handle({ ...envelope, id: 2, operation: 'capture' });
    assert(before.ok && before.capture);
    assert.throws(
      () =>
        runtime.handle({
          ...envelope,
          id: 3,
          operation: 'advance',
          steps: 1,
          commands: [
            {
              sequence: 1,
              command: { type: 'fluid-overflow', target: 'junction', direction: ['east'] },
            },
          ],
        }),
      /Invalid command/,
    );
    const after = runtime.handle({ ...envelope, id: 3, operation: 'capture' });
    assert(after.ok && after.capture);
    assert.deepEqual(after.capture, before.capture);
  } finally {
    runtime.dispose();
  }
});

test('real pickup removal and recycled slots preserve presentation generations', () => {
  const initial = new Simulation(worldFixture());
  const snapshot = initial.capture();
  initial.dispose();
  snapshot.entities.push({
    id: 'pile',
    kind: 'pile',
    pile: { item: 'scrap', quantity: 1 },
    transform: {
      position: { ...snapshot.definition.spawn },
      facing: 0,
      moving: false,
      sprinting: false,
    },
  });
  const player = snapshot.entities.find((entity) => entity.kind === 'player')!;
  player.inventory!.slots = Array.from({ length: 24 }, (_, index) => ({
    item: 'scrap',
    quantity: index === 23 ? 99 : 100,
  }));
  player.transform!.position = {
    ...snapshot.definition.deposits[0].position,
    x: snapshot.definition.deposits[0].position.x + 1.5,
  };
  // This fixture edits the physical initial conditions rather than continuing a native snapshot.
  rebuildPhysics(snapshot);
  snapshot.entities.find((entity) => entity.id === 'pile')!.transform!.position = {
    ...player.transform!.position,
  };
  const world = new Simulation(worldFixture(), { snapshot });
  const cache = new PresentationCache();
  const initialPacket = world.publish(new Set(), true);
  cache.apply(initialPacket, 1);
  const oldMapping = initialPacket.mappings.find((mapping) => mapping.id === 'pile')!;
  world.step(still, [{ type: 'pickup', target: 'pile' }]);
  const packet = world.publish(new Set());
  cache.apply(packet, 1);
  assert.equal(world.inspect(['pile']).length, 0);
  assert.equal(cache.size, snapshot.entities.length - 1);
  assert.equal(cache.read().inventory['scrap'], 2400);
  world.step(still, [{ type: 'salvage', target: snapshot.definition.deposits[0].id }]);
  for (let index = 0; index < 60; index++) world.step(still);
  const reused = world.publish(new Set(), true);
  const mapping = reused.mappings.find((entry) => entry.kind === 'pile')!;
  assert.equal(mapping.slot, oldMapping.slot);
  assert(mapping.generation > oldMapping.generation);
  cache.apply(reused, 1);
  assert.equal(cache.read().ground?.length, 1);
  world.dispose();
  cache.dispose();
});

test('publications accept entity slots past the old 250,000 limit and still refuse impossible ones', () => {
  const world = new Simulation(worldFixture());

  const moveTo = (slot: number) => {
    const packet = structuredClone(world.publish(new Set(), true));
    const rows = new Float64Array(packet.rows);
    const last = packet.mappings.find((mapping) => mapping.kind === 'deposit')!;
    for (let at = 0; at < rows.length; at += PRESENTATION_STRIDE)
      if (rows[at] === last.slot) rows[at] = slot;
    last.slot = slot;
    return { packet, id: last.id };
  };

  const cache = new PresentationCache();
  const far = moveTo(900_000);
  cache.apply(far.packet, 1);
  assert(cache.read().deposits.some((deposit) => deposit.id === far.id));
  assert.throws(() => cache.apply(moveTo(MAX_ENTITIES).packet, 1), /Invalid/);
  world.dispose();
  cache.dispose();
});

test('full cache replacement grows from 1000 to 100000 real ground entities', () => {
  const seed = new Simulation(worldFixture());
  const snapshot = seed.capture();
  seed.dispose();
  const cache = new PresentationCache();
  for (const count of [1000, 100000]) {
    snapshot.entities = snapshot.entities.filter((e) => e.kind !== 'pile');
    for (let i = 0; i < count; i++)
      snapshot.entities.push({
        id: `pile-${i}`,
        kind: 'pile',
        pile: { item: 'scrap', quantity: 1 },
        transform: { position: { x: 1, y: 0, z: 1 }, facing: 0, moving: false, sprinting: false },
      });
    const world = new Simulation(worldFixture(), { snapshot });
    const full = world.publish(new Set(), true);
    full.version = count;
    full.base = count - 1;
    cache.apply(full, 1);
    assert.equal(cache.size, count + 2);
    world.dispose();
  }
  cache.dispose();
  // The 100k-entity pass takes ~1 s alone but 4–6 s on shared CI runners under coverage.
}, 20_000);

test('decoder preserves precision and development views reject nested mutation', () => {
  const world = new Simulation(worldFixture());
  world.step({ x: 0.25, z: 0.75, sprint: true });
  const cache = new PresentationCache(true);
  const packet = world.publish(new Set(), true);
  cache.apply(packet, 1);
  assert.deepEqual(cache.read().player, world.view.player);
  assert.equal(Reflect.set(cache.read().opening!.state, 'moved', false), false);
  new Float64Array(packet.rows).fill(0);
  assert.deepEqual(cache.read().player, world.view.player);
  world.dispose();
  cache.dispose();
});

test('a missing delta resynchronizes once and delivers buffered outcomes once', async () => {
  const runtime = new SimulationRuntime();
  let advances = 0,
    resyncs = 0;
  const s = session({
    dispose: () => runtime.dispose(),
    send(request) {
      const reply = runtime.handle(request);
      if (request.operation === 'advance' && ++advances === 1 && reply.packet) {
        reply.packet.version++;
        reply.packet.base++;
      }
      if (request.operation === 'resync') resyncs++;
      return reply;
    },
  });
  const events: SessionEvent[] = [];
  s.events$.subscribe((e) => events.push(e));
  await s.ready;
  s.enqueue({ type: 'craft', recipe: 'metal-plate', quantity: 1 });
  s.advance(0.05);
  await s.settled();
  s.flushCompleted();
  assert.equal(s.failed, false);
  assert.equal(resyncs, 1);
  assert.equal(events.length, 1);
  assert.equal(s.readView().tick, 1);
  s.dispose();
});

test('event overflow fails visibly and a disposed generation cannot deliver events', async () => {
  const runtime = new SimulationRuntime();
  let overflow = false;
  const s = session({
    dispose: () => runtime.dispose(),
    send(request) {
      const reply = runtime.handle(request);
      if (overflow)
        reply.events = Array.from({ length: 4097 }, (_, i) => ({
          id: i + 1,
          tick: 0,
          event: { kind: 'salvage-attention', reason: 'bag-full' },
        }));
      return reply;
    },
  });
  await s.ready;
  overflow = true;
  assert.throws(() => s.advance(0.05), /overflow/);
  assert(s.failed);
  s.dispose();
});

test('an outstanding reply from a disposed generation cannot notify its replacement', async () => {
  const runtime = new SimulationRuntime();
  let complete!: () => void;
  const previous = session({
    dispose: () => runtime.dispose(),
    send(request) {
      const reply = runtime.handle(request);
      return request.operation === 'advance'
        ? new Promise((resolve) => {
            complete = () => resolve(reply);
          })
        : reply;
    },
  });
  await previous.ready;
  const received: SessionEvent[] = [];
  previous.events$.subscribe((event) => received.push(event));
  previous.enqueue({ type: 'craft', recipe: 'metal-plate', quantity: 1 });
  previous.advance(0.05);
  previous.dispose();
  const replacement = session();
  await replacement.ready;
  replacement.events$.subscribe((event) => received.push(event));
  complete();
  await previous.settled().catch(() => undefined);
  assert.deepEqual(received, []);
  replacement.dispose();
});

test('old versions and operation-specific malformed requests fail before world replacement', () => {
  const runtime = new SimulationRuntime();
  assert.throws(
    () =>
      runtime.handle({
        protocol: 2,
        id: 1,
        generation: 1,
        revision: 0,
        operation: 'capture',
        steps: 1,
      }),
    /payload/,
  );
  assert.throws(
    () =>
      runtime.handle({
        protocol: 1,
        id: 1,
        generation: 1,
        revision: 0,
        operation: 'initialize',
        definition: worldFixture(),
      }),
    /envelope/,
  );
  assert.throws(
    () => runtime.handle({ protocol: 2, id: 1, generation: 1, revision: 0, operation: 'advance' }),
    /credits/,
  );
  const ready = runtime.handle({
    protocol: 2,
    id: 1,
    generation: 1,
    revision: 0,
    operation: 'initialize',
    definition: worldFixture(),
  });
  assert(ready.ok);
  const bad = new Simulation(worldFixture()).capture();
  Reflect.set(bad, 'version', 1);
  const rejected = runtime.handle({
    protocol: 2,
    id: 2,
    generation: 2,
    revision: 0,
    operation: 'initialize',
    definition: worldFixture(),
    capture: {
      world: bad,
      ledger: { accepted: 0, applied: 0, cancelled: 0, lastApplied: 0 },
      pending: [],
    },
  });
  assert(!rejected.ok);
  const captured = runtime.handle({
    protocol: 2,
    id: 3,
    generation: 1,
    revision: 0,
    operation: 'capture',
  });
  assert(captured.ok && captured.capture);
  runtime.dispose();
});
