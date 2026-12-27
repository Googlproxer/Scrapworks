import type { WorldDefinition } from '@contracts/world';
import type { SavePacker } from './save-packer';
import type { RuntimeReply, RuntimeRequest } from '@contracts/simulation';

export interface SimulationPort {
  warmup?(): Promise<void>;
  subscribeFailure?(listener: (error: Error) => void): () => void;
  send(request: RuntimeRequest): RuntimeReply | Promise<RuntimeReply>;
  /** Packs this session's saves. Without one, the session cannot be saved. */
  createPacker?(definition: WorldDefinition): SavePacker;
  dispose(): void;
}

export type SimulationPortFactory = () => SimulationPort;
