const { rebuildPhysics } = await import('../../tools/testing/rebuild-physics.ts');
import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { SimulationSnapshot } from '../contracts/simulation.ts';
import type { WorldCommand, WorldDefinition } from '../contracts/world.ts';
const { Simulation } = await import('./ecs-runtime.ts');
const { OPENING_CONTENT } = await import('../content/opening.ts');
const { assertSnapshot } = await import('./capture.ts');

const still = { x: 0, z: 0, sprint: false };
const definition: WorldDefinition = {
  version: 1,
  id: 'resource-gate-tests',
  grid: { origin: { x: 0, z: 0 }, columns: 10, rows: 10, metresPerCell: 2 },
  terrain: Array.from({ length: 100 }, () => 'soil'),
  spawn: { x: 1.5, y: 0, z: 1.5 },
  deposits: [
    {
      id: 'salt',
      kind: 'lithium-salt',
      quantity: 40,
      position: { x: 3, y: 0, z: 1 },
      footprint: { width: 1, depth: 1 },
      rotation: 0,
    },
  ],
  blockers: [],
};

type Sim = InstanceType<typeof Simulation>;

function setup(edit?: (snapshot: SimulationSnapshot) => void): Sim {
  const initial = new Simulation(definition, { contentVersion: OPENING_CONTENT.version });
  if (!edit) return initial;
  const snapshot = initial.capture();
  initial.dispose();
  edit(snapshot);
  rebuildPhysics(snapshot);
  return new Simulation(definition, { snapshot });
}

const salt = (snapshot: SimulationSnapshot) =>
  snapshot.entities.find((entity) => entity.id === 'salt')!;

const command = (sim: Sim, value: WorldCommand) => sim.step(still, [value]).commandResults[0];

const run = (sim: Sim, seconds: number) => {
  for (let n = 0; n < Math.round(seconds / 0.05); n++) sim.step(still);
};

test('a gated deposit starts sealed, refuses salvage and publishes its sealed state', () => {
  const sim = setup();
  assert.equal(sim.view.deposits[0].sealed, true);
  assert.equal(command(sim, { type: 'salvage', target: 'salt' }).reason, 'needs-restoration');
  assert.equal(sim.view.opening!.state.salvage, null);
  assert.equal(sim.view.deposits[0].quantity, 40);
  sim.dispose();
});

test('an opened gated deposit can be salvaged and keeps its opening through saves', () => {
  const sim = setup((snapshot) => {
    salt(snapshot).deposit!.opened = true;
  });
  assert.equal(sim.view.deposits[0].sealed, undefined);
  assert(command(sim, { type: 'salvage', target: 'salt' }).accepted);
  run(sim, 10);
  assert(sim.view.inventory['lithium-salt']! > 0);
  assert.equal(sim.view.opening!.extracted['lithium-salt'], sim.view.inventory['lithium-salt']);
  const saved = sim.capture();
  assert.equal(salt(saved).deposit!.opened, true);
  assert.doesNotThrow(() => assertSnapshot(saved, OPENING_CONTENT));
  sim.dispose();

  const invalid = structuredClone(saved);
  (salt(invalid).deposit as { opened?: unknown }).opened = false;
  assert.throws(() => assertSnapshot(invalid, OPENING_CONTENT), /deposit/i);
});
