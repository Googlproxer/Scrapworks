/// <reference lib="webworker" />
import type { SaveWorkerReply, SaveWorkerRequest } from '../contracts/save-frame';
import type { WorldDefinition } from '../contracts/world';
import { savedBuffers } from '../core/saved-world';
import { SaveAssembler } from '../simulation/save-assembler';
import { savedWorldFault } from '../simulation/saved-world-check';

const assembler = new SaveAssembler();
let definition: WorldDefinition | undefined;

// Requests run in order. A failure outside a save reaches the page through the worker's error event,
// which replaces this worker, because its held parts can no longer be trusted.
addEventListener('message', ({ data }: MessageEvent<SaveWorkerRequest>) => {
  if (data.kind === 'start') {
    // The identity of a map is worked out once, and only kept for a map that cannot change.
    definition = Object.freeze(data.definition);
    return;
  }
  if (data.kind === 'follow') {
    assembler.follow(data.follow);
    return;
  }
  const { id } = data;
  let reply: SaveWorkerReply;
  try {
    const world = assembler.save(data.frame);
    reply = { id, saved: { world, fault: savedWorldFault(world, definition!) } };
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) };
  }
  postMessage(reply, 'saved' in reply ? savedBuffers(reply.saved.world) : []);
});
