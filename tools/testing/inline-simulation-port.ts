import type { RuntimeReply, RuntimeRequest } from '@contracts/simulation';
import { SimulationRuntime } from '../../src/session/runtime';
import type { SimulationPort } from '../../src/session/port';
import type { SavePacker } from '../../src/session/save-packer';
import type { PackedSave } from '../../src/contracts/save';
import type { WorldDefinition } from '../../src/contracts/world';
import type { SaveFollow, SaveFrame } from '../../src/contracts/save-frame';
import { SaveAssembler } from '../../src/simulation/save-assembler';
import { savedWorldFault } from '../../src/simulation/saved-world-check';

/** Packs in place. Copies each message, as sending it to a worker would. */
class InlineSavePacker implements SavePacker {
  public readonly failed = false;
  private readonly assembler = new SaveAssembler();

  public constructor(private readonly definition: WorldDefinition) {}

  public follow(follow: SaveFollow): void {
    this.assembler.follow(follow);
  }

  public async save(frame: SaveFrame): Promise<PackedSave> {
    const world = this.assembler.save(structuredClone(frame));
    return { world, fault: savedWorldFault(world, this.definition) };
  }

  public retire(): void {
    // Nothing outlives the call.
  }
}

/** Test/development composition only; never imported by the normal application factory. */
export class InlineSimulationPort implements SimulationPort {
  private runtime?: SimulationRuntime;

  constructor() {
    this.runtime = new SimulationRuntime();
  }

  public send(request: RuntimeRequest): RuntimeReply {
    if (!this.runtime) throw new Error('Disposed inline port');
    return this.runtime.handle(request);
  }

  public createPacker(definition: WorldDefinition): SavePacker {
    return new InlineSavePacker(definition);
  }

  public dispose(): void {
    this.runtime?.dispose();
    this.runtime = undefined;
  }
}
