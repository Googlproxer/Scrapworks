/// <reference lib="webworker" />
import type { SaveWorkerReply, SaveWorkerRequest } from '../contracts/save-frame';
import { savedBuffers } from '../core/saved-world';
import { SaveAssembler } from '../simulation/save-assembler';

const assembler = new SaveAssembler();

// Requests run in order. A failure outside a save reaches the page through the worker's error event,
// which replaces this worker, because its held parts can no longer be trusted.
addEventListener('message', ({ data }: MessageEvent<SaveWorkerRequest>) => {
  if (data.kind === 'follow') {
    assembler.follow(data.follow);
    return;
  }
  const { id } = data;
  let reply: SaveWorkerReply;
  try {
    reply = { id, saved: assembler.save(data.frame) };
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) };
  }
  postMessage(reply, 'saved' in reply ? savedBuffers(reply.saved) : []);
});
