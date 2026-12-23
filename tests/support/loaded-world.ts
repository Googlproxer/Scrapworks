import assert from 'node:assert/strict';
import type { WorldPosition } from '@contracts/world';
import type { Simulation } from '@simulation/ecs-runtime';

/** Metres a loose object may end up away from where it would have been without the reload. */
const LOOSE_METRES = 0.01;

/**
 * A loaded world goes on as the saved one, exactly for the factory and closely for loose objects
 * and a player pushing them: contacts settle afresh after a load, which moves them very slightly.
 */
export function assertContinues(loaded: Simulation, original: Simulation, label: string): void {
  const { bodies: actual = [], player, ...rest } = loaded.view;
  const { bodies: expected = [], player: originalPlayer, ...others } = original.view;
  assert.deepEqual(rest, others, label);
  assertNear(player.position, originalPlayer.position, `${label}: the player`);
  assert.deepEqual(
    actual.map(({ id }) => id),
    expected.map(({ id }) => id),
    label,
  );
  actual.forEach(({ id, position }, index) =>
    assertNear(position, expected[index].position, `${label}: ${id}`),
  );
}

function assertNear(actual: WorldPosition, expected: WorldPosition, label: string): void {
  const moved = Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z);
  assert(moved < LOOSE_METRES, `${label} is ${moved} m away`);
}
