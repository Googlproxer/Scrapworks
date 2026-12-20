import { MACHINES, isMachineKind } from '@content/factory';

export type InspectorLayout = 'frame' | 'side';

/**
 * Machines with item buffers (recyclers, fabricators, labs, extractors, coal generators and
 * storage) keep the large frame, because moving stacks needs the bag beside them. Everything
 * else (generators, batteries, pipes, junctions, tanks, belts and sorters) opens as a side
 * panel that leaves the world visible.
 */
export function inspectorLayout(kind: string | undefined): InspectorLayout {
  if (!kind) return 'frame';
  if (!isMachineKind(kind)) return 'side';
  const machine = MACHINES[kind];
  return machine.inputSlots + machine.outputSlots > 0 ? 'frame' : 'side';
}
