import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { BuildingView, WorldEntityDefinition } from '@contracts/world';
import { cableEnds, powerTerminalPosition } from '@content/machinery-spatial';
import { metresToScene } from '@core/world-grid';

const SEGMENTS = 12;

export const WIRE_POINTS = SEGMENTS + 1;

/** A short cable dips this far below the line between its ends, in scene centimetres. */
const MIN_SAG = 35;
/** A long span dips by this share of its length. */
const SAG_RATIO = 0.03;

/** Matches the machine model's terminal, including its quarter-turn orientation. */
export function powerTerminal(
  machine: Pick<WorldEntityDefinition, 'position' | 'rotation'>,
): Vector3 {
  const { x, y, z } = metresToScene(powerTerminalPosition(machine));
  return new Vector3(x, y, z);
}

/** Every wire has the same number of points, so a preview can reuse one mesh. */
export function powerWirePoints(from: Vector3, to: Vector3): Vector3[] {
  const sag = Math.max(MIN_SAG, Vector3.Distance(from, to) * SAG_RATIO);
  return Array.from({ length: WIRE_POINTS }, (_, index) => {
    const along = index / SEGMENTS;
    const point = Vector3.Lerp(from, to, along);
    point.y -= 4 * sag * along * (1 - along);
    return point;
  });
}

/** The hanging cable between two buildings, from mast to mast when both are pylons. */
export function powerWire(from: BuildingView, to: BuildingView): Vector3[] {
  const [a, b] = cableEnds(from, to).map((end) => {
    const { x, y, z } = metresToScene(end);
    return new Vector3(x, y, z);
  });
  return powerWirePoints(a, b);
}
