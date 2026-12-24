/// <reference lib="webworker" />
import type { RuntimeReply } from '../contracts/simulation';
import { frameBuffers } from '../core/frame-buffers';
import {
  isBootstrapMessage,
  isBootstrapVersion,
  SIMULATION_READY,
  type ChunkIdScope,
  type SimulationFault,
} from '../contracts/worker-bootstrap';

// The worker bundler inherits build constants and bypasses environment file replacements.
declare const SCRAPWORKS_TESTING_CHECKPOINTS: boolean;
const testingCheckpointsEnabled =
  typeof SCRAPWORKS_TESTING_CHECKPOINTS !== 'undefined' && SCRAPWORKS_TESTING_CHECKPOINTS;

// Install the message boundary before loading the asynchronous WASM dependency.
// Module evaluation must not leave early initialize messages without a listener.
const ready = import('../session/runtime').then(
  ({ SimulationRuntime }) => new SimulationRuntime(testingCheckpointsEnabled),
);
let failed = false;

function fatal(error: unknown): void {
  if (failed) return;
  failed = true;
  if (error instanceof Error && error.stack)
    postMessage({
      kind: 'simulation-fault',
      stack: error.stack,
      chunkIds: (globalThis as ChunkIdScope)._posthogChunkIds,
    } satisfies SimulationFault);
  // Surface asynchronous bootstrap failures through the existing native worker error boundary.
  queueMicrotask(() => {
    throw error instanceof Error ? error : new Error(String(error));
  });
}

void ready.catch(fatal);
addEventListener('message', (event: MessageEvent<unknown>) => {
  if (isBootstrapMessage(event.data, 'simulation-warmup')) {
    if (!isBootstrapVersion(event.data)) {
      fatal(new Error('Invalid simulation bootstrap version'));
      return;
    }
    void ready.then(() => postMessage(SIMULATION_READY)).catch(fatal);
    return;
  }
  void ready
    .then((runtime) => {
      if (failed) return;
      const reply: RuntimeReply = runtime.handle(event.data);
      postMessage(
        reply,
        reply.frame
          ? frameBuffers(reply.frame)
          : reply.packet
            ? [
                reply.packet.rows,
                reply.packet.removed,
                ...(reply.packet.rotations ? [reply.packet.rotations] : []),
                ...(reply.follow ? [reply.follow.buffer as ArrayBuffer] : []),
              ]
            : [],
      );
    })
    .catch(fatal);
});
