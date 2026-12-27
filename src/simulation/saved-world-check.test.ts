import assert from 'node:assert/strict';
import { test } from 'vitest';
import { worldFixture } from '../../tests/support/world-fixture';
import { packWorld } from '../core/saved-world';
import { Simulation } from './ecs-runtime';
import { savedWorldFault } from './saved-world-check';

test('a saved world is checked as it would be when loaded', () => {
  const definition = worldFixture();
  const simulation = new Simulation(definition);
  const snapshot = simulation.capture();
  simulation.dispose();
  assert.equal(savedWorldFault(packWorld(snapshot), definition), undefined);
  const player = snapshot.entities.find(({ kind }) => kind === 'player')!;
  Object.assign(player.opening!.minifab, {
    owned: false,
    output: [{ item: 'plate', quantity: 1 }],
  });
  assert.equal(savedWorldFault(packWorld(snapshot), definition), 'Unowned MiniFab work');
});
