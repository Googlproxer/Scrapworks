import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { WorldEntityDefinition } from '@contracts/world';
import { powerTerminalPosition } from '@content/machinery-spatial';
import { metresToScene } from '@core/world-grid';

/** Matches the machine model's terminal, including its quarter-turn orientation. */
export function powerTerminal(
  machine: Pick<WorldEntityDefinition, 'position' | 'rotation'>,
): Vector3 {
  const { x, y, z } = metresToScene(powerTerminalPosition(machine));
  return new Vector3(x, y, z);
}

export const powerWirePoints = (from: Vector3, to: Vector3): Vector3[] => [
  from,
  new Vector3((from.x + to.x) / 2, (from.y + to.y) / 2 - 35, (from.z + to.z) / 2),
  to,
];
