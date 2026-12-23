import assert from 'node:assert/strict';
import type { SimulationSnapshot } from '@contracts/simulation';
import { unpackWorld } from '@core/saved-world';
import type { Simulation } from '@simulation/ecs-runtime';
import { SaveAssembler } from '@simulation/save-assembler';

/** Receives a simulation's save parts as the save worker does. */
export class FollowedSave {
  private assembler = new SaveAssembler();

  public get heldBytes(): number {
    return this.assembler.heldBytes;
  }

  /** Pass on this tick's share. */
  public follow(simulation: Simulation): void {
    const follow = simulation.follow();
    if (follow) this.assembler.follow(structuredClone(follow));
  }

  /** Save, and check that the result is the world that `capture` copies whole. */
  public check(simulation: Simulation, label: string, restart = false): SimulationSnapshot {
    if (restart) this.assembler = new SaveAssembler();
    const frame = structuredClone(simulation.save(restart));
    const saved = unpackWorld(this.assembler.save(frame), simulation.definition);
    const { definition: _saved, ...actual } = saved;
    const { definition: _expected, ...expected } = simulation.capture();
    assert.deepEqual(actual, expected, label);
    return saved;
  }
}
