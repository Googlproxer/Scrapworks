import type { SaveFrame } from '../contracts/save-frame';

/** Every byte array of a frame, for a transfer between threads without a copy. */
export function frameBuffers(frame: SaveFrame): ArrayBuffer[] {
  return [
    frame.follow,
    frame.resources,
    frame.others,
    ...Object.values(frame.order),
    ...Object.values(frame.machines),
    ...Object.values(frame.belts),
  ].flatMap((value: unknown) => (ArrayBuffer.isView(value) ? [value.buffer as ArrayBuffer] : []));
}
