import type { RuntimeRequest, RuntimeReply } from '../contracts/simulation.ts';
import type { SimulationPort } from './port.ts';
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
const { WorkerSimulationPort } = await import('./worker-port.ts');
const { GameSession } = await import('./game-session.ts');
const { SimulationRuntime } = await import('./runtime.ts');
import { worldFixture } from '../../tests/support/world-fixture.ts';
import {
  SIMULATION_READY,
  SIMULATION_WARMUP,
  type ChunkIdScope,
} from '../contracts/worker-bootstrap.ts';
const definition = worldFixture();

class FakeWorker extends EventTarget {
  public terminated = 0;
  public requests: RuntimeRequest[] = [];
  public removed: string[] = [];

  public override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ) {
    this.removed.push(type);
    super.removeEventListener(type, callback, options);
  }

  public reply(reply: RuntimeReply) {
    this.dispatchEvent(new MessageEvent('message', { data: reply }));
  }

  public crash(message: string) {
    const event = Object.assign(new Event('error', { cancelable: true }), { message });
    this.dispatchEvent(event);
    assert(event.defaultPrevented);
  }

  public postMessage(request: RuntimeRequest) {
    this.requests.push(request);
  }

  public terminate() {
    this.terminated++;
  }
}

const request = (id: number, operation: 'resync' | 'save' = 'resync'): RuntimeRequest => ({
  protocol: 2,
  id,
  generation: 1,
  revision: 0,
  operation,
});

test('packing a whole world may take far longer than an ordinary request, but not forever', async () => {
  vi.useFakeTimers();
  try {
    const worker = new FakeWorker(),
      port = new WorkerSimulationPort(worker as unknown as Worker);
    const settled = port.send(request(1, 'save')).then(
      () => 'replied',
      () => 'failed',
    );
    await vi.advanceTimersByTimeAsync(port.timeoutMs * 2);
    assert.equal(worker.terminated, 0);
    await vi.advanceTimersByTimeAsync(port.worldTimeoutMs);
    assert.equal(await settled, 'failed');
    assert.equal(worker.terminated, 1);
  } finally {
    vi.useRealTimers();
  }
});

test('worker timeout, message failure and disposal settle every outstanding request exactly once', async () => {
  vi.useFakeTimers();
  try {
    for (const reason of ['timeout', 'message', 'dispose', 'error']) {
      const worker = new FakeWorker(),
        port = new WorkerSimulationPort(worker as unknown as Worker);
      port.timeoutMs = 5;
      const failures = [];
      port.subscribeFailure((error) => failures.push(error.message));
      const pending = [1, 2, 3].map((id) => port.send(request(id)));
      const outcomes = Promise.allSettled(pending);
      if (reason === 'message') worker.dispatchEvent(new Event('messageerror'));
      if (reason === 'dispose') port.dispose();
      if (reason === 'error') worker.crash('crashed');
      if (reason === 'timeout') await vi.advanceTimersByTimeAsync(port.timeoutMs);
      assert((await outcomes).every((result) => result.status === 'rejected'));
      assert.equal(worker.terminated, 1);
      assert.equal(failures.length, 1);
      assert.deepEqual(worker.removed.sort(), ['error', 'message', 'messageerror']);
      worker.dispatchEvent(new Event('messageerror'));
      port.dispose();
      assert.equal(worker.terminated, 1);
      await assert.rejects(port.send(request(4)), /Disposed/);
    }
  } finally {
    vi.useRealTimers();
  }
});
test('an idle worker crash reaches the owning session without a pending request', async () => {
  const worker = new FakeWorker(),
    port = new WorkerSimulationPort(worker as unknown as Worker),
    runtime = new SimulationRuntime();
  worker.postMessage = (request) => queueMicrotask(() => worker.reply(runtime.handle(request)));
  const failures = [];
  const session = new GameSession(definition, {
    portFactory: () => port,
    onFailure: (error) => failures.push(error),
  });
  await session.ready;
  session.setPaused(true);
  await session.settled();
  const before = session.view;
  worker.crash('idle crash');
  assert.equal(session.failed, true);
  assert.equal(failures.length, 1);
  assert.deepEqual(session.view, before);
  session.dispose();
  runtime.dispose();
});

test('worker failure notification respects unsubscribe and replays the terminal error to late owners', () => {
  const worker = new FakeWorker();
  const port = new WorkerSimulationPort(worker as unknown as Worker);
  const removed: Error[] = [];
  const received: Error[] = [];
  const late: Error[] = [];
  const unsubscribe = port.subscribeFailure((error) => removed.push(error));
  unsubscribe();
  port.subscribeFailure((error) => received.push(error));
  worker.crash('terminal crash');
  port.subscribeFailure((error) => late.push(error));
  port.dispose();
  assert.deepEqual(removed, []);
  assert.equal(received.length, 1);
  assert.deepEqual(late, received);
});

test('a worker crash keeps the stack from inside the simulation', () => {
  const worker = new FakeWorker();
  const port = new WorkerSimulationPort(worker as unknown as Worker);
  const received: Error[] = [];
  port.subscribeFailure((error) => received.push(error));
  const stack = 'Error: belt jam\n    at step (simulation.worker.js:10:5)';
  const scope = globalThis as ChunkIdScope;
  scope._posthogChunkIds = { page: 'page-map' };
  worker.dispatchEvent(
    new MessageEvent('message', {
      data: { kind: 'simulation-fault', stack, chunkIds: { worker: 'worker-map' } },
    }),
  );
  assert.deepEqual(scope._posthogChunkIds, { page: 'page-map', worker: 'worker-map' });
  delete scope._posthogChunkIds;
  assert.equal(received.length, 0);
  worker.crash('Uncaught Error: belt jam');
  assert.equal(received[0].message, 'Uncaught Error: belt jam');
  assert.equal(received[0].stack, stack);
});

test('warmup is shared, sends no world initialization, and waits for versioned readiness', async () => {
  const worker = new FakeWorker();
  const port = new WorkerSimulationPort(worker as unknown as Worker);
  const ready = port.warmup();
  assert.equal(port.warmup(), ready);
  assert.deepEqual(worker.requests, [SIMULATION_WARMUP]);
  let settled = false;
  void ready.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  worker.dispatchEvent(new MessageEvent('message', { data: SIMULATION_READY }));
  await ready;
  assert.equal(settled, true);
  assert.equal(worker.terminated, 0);
  port.dispose();
});

test('bootstrap failure, timeout and disposal reject readiness and terminate once', async () => {
  vi.useFakeTimers();
  try {
    for (const reason of ['version', 'timeout', 'dispose', 'error']) {
      const worker = new FakeWorker();
      const port = new WorkerSimulationPort(worker as unknown as Worker);
      port.timeoutMs = 5;
      const ready = port.warmup();
      const rejected = assert.rejects(ready);
      if (reason === 'version')
        worker.dispatchEvent(
          new MessageEvent('message', {
            data: { ...SIMULATION_READY, version: 999 },
          }),
        );
      if (reason === 'timeout') await vi.advanceTimersByTimeAsync(5);
      if (reason === 'dispose') port.dispose();
      if (reason === 'error') worker.crash('bootstrap crash');
      await rejected;
      await assert.rejects(port.warmup());
      port.dispose();
      assert.equal(worker.terminated, 1);
    }
  } finally {
    vi.useRealTimers();
  }
});

test('pausing and resuming over and over while the worker is busy sends only the latest state', async () => {
  const worker = new FakeWorker(),
    runtime = new SimulationRuntime(),
    port: SimulationPort = new WorkerSimulationPort(worker as unknown as Worker),
    failures: string[] = [];
  port.createPacker = undefined; // Nothing is saved here.
  const session = new GameSession(definition, {
    portFactory: () => port,
    onFailure: (error) => failures.push(error.message),
  });

  const answer = async () => {
    worker.reply(runtime.handle(worker.requests.shift()!));
    await new Promise((resolve) => setTimeout(resolve));
  };

  try {
    await answer();
    const cancelled = session.enqueue({ type: 'salvage', target: null });
    for (let press = 0; press < 20; press++) session.pause(press % 2 === 0);
    session.pause();
    session.pause(false);
    session.advance(0.05);
    assert.deepEqual(failures, []);
    assert.equal(worker.requests.length, 1);
    await answer();
    assert.deepEqual(
      worker.requests.map(({ operation, active }) => [operation, active]),
      [['activity', true]],
    );
    await answer();
    session.advance(0.05);
    assert.equal(worker.requests[0].operation, 'advance');
    await answer();
    assert.deepEqual(failures, []);
    assert.equal(session.readView().tick, 2, 'the frame that waited is caught up');
    assert.deepEqual(
      session.acknowledgements.map(({ sequence, result }) => [sequence, result]),
      [[cancelled, 'cancelled']],
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});
