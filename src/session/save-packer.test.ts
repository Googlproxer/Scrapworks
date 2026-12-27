import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { InlineSimulationPort } from '../../tools/testing/inline-simulation-port';
import { worldFixture } from '../../tests/support/world-fixture';
import type { WorldDefinition } from '../contracts/world';
import type { SaveWorkerReply, SaveWorkerRequest } from '../contracts/save-frame';
import { unpackWorld } from '../core/saved-world';
import { SaveAssembler } from '../simulation/save-assembler';
import { savedWorldFault } from '../simulation/saved-world-check';
import { GameSession } from './game-session';
import { WorkerSavePacker } from './save-packer';

/** Answers a save only when told to, so a test can act while it is being packed. */
class FakeSaveWorker extends EventTarget {
  public terminated = 0;
  private readonly assembler = new SaveAssembler();
  private readonly waiting: (() => void)[] = [];
  private definition?: WorldDefinition;

  public postMessage(request: SaveWorkerRequest, transfer: ArrayBuffer[]): void {
    const data = structuredClone(request, { transfer });
    if (data.kind === 'start') this.definition = data.definition;
    else if (data.kind === 'follow') this.assembler.follow(data.follow);
    else
      this.waiting.push(() => {
        const world = this.assembler.save(data.frame);
        const fault = savedWorldFault(world, this.definition!);
        this.reply({ id: data.id, saved: { world, fault } });
      });
  }

  private reply(data: SaveWorkerReply): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  public finish(): void {
    for (const reply of this.waiting.splice(0)) reply();
  }

  public crash(): void {
    this.dispatchEvent(
      Object.assign(new Event('error', { cancelable: true }), { message: 'Out of memory' }),
    );
  }

  public terminate(): void {
    this.terminated++;
  }
}

function setup() {
  const workers: FakeSaveWorker[] = [];

  class Port extends InlineSimulationPort {
    public override createPacker(definition: WorldDefinition) {
      const worker = new FakeSaveWorker();
      workers.push(worker);
      return new WorkerSavePacker(definition, worker as unknown as Worker);
    }
  }

  const session = new GameSession(worldFixture(), { portFactory: () => new Port() });
  return { session, workers };
}

const walk = (session: GameSession) => {
  session.setMovement({ x: 1, z: 0 });
  session.advance(0.05);
  session.flushCompleted();
};

test('play continues while a save is packed, and the save holds the moment of the copy', async () => {
  const { session, workers } = setup();
  await session.ready;
  walk(session);
  const { world } = await session.capture();
  const { packed } = await session.save();
  for (let step = 0; step < 5; step++) walk(session);
  assert(session.view.tick > world.resources.tick);
  workers[0].finish();
  assert.deepEqual(unpackWorld((await packed).world, world.definition), world);
  session.dispose();
  assert.equal(workers[0].terminated, 1);
});

test('the save worker starts with play, while its script is sure to be available', async () => {
  const { session, workers } = setup();
  await session.ready;
  // Validating or preparing a save never plays, and needs no worker.
  assert.equal(workers.length, 0);
  walk(session);
  assert.equal(workers.length, 1);
  walk(session);
  const { packed } = await session.save();
  workers[0].finish();
  await packed;
  assert.equal(workers.length, 1);
  session.dispose();
});

test('a session that ends still finishes the save it had copied', async () => {
  const { session, workers } = setup();
  await session.ready;
  const { world } = await session.capture();
  const { packed } = await session.save();
  session.dispose();
  assert.equal(workers[0].terminated, 0);
  workers[0].finish();
  assert.deepEqual(unpackWorld((await packed).world, world.definition), world);
  assert.equal(workers[0].terminated, 1);
});

test('a save worker that stops fails its save, and the next save starts a new one from nothing', async () => {
  const { session, workers } = setup();
  await session.ready;
  walk(session);
  const first = await session.save();
  const failure = assert.rejects(first.packed, /Out of memory/);
  workers[0].crash();
  await failure;
  assert.equal(workers[0].terminated, 1);
  assert.equal(session.failed, false);
  walk(session);
  const { world } = await session.capture();
  const second = await session.save();
  workers[1].finish();
  assert.deepEqual(unpackWorld((await second.packed).world, world.definition), world);
  session.dispose();
});

test('a save worker that never answers fails its save instead of blocking every later one', async () => {
  vi.useFakeTimers();
  try {
    const { session, workers } = setup();
    await session.ready;
    walk(session);
    const { packed } = await session.save();
    const failure = assert.rejects(packed, /took too long/);
    await vi.advanceTimersByTimeAsync(180000);
    await failure;
    assert.equal(workers[0].terminated, 1);
    const second = await session.save();
    workers[1].finish();
    await second.packed;
    assert.equal(vi.getTimerCount(), 0);
    session.dispose();
  } finally {
    vi.useRealTimers();
  }
});
