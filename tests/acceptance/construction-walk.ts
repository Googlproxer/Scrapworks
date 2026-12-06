import type { BuildingView, WorldDefinition, WorldPosition } from '../../src/contracts/world.ts';
import type { WorldCollider } from '../../src/core/world-collision.ts';

export interface GroundRectangle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function groundRectangle(collider: WorldCollider): GroundRectangle {
  const halfX = collider.shape === 'box' ? collider.width / 2 : collider.radius;
  const halfZ = collider.shape === 'box' ? collider.depth / 2 : collider.radius;
  return {
    minX: collider.center.x - halfX,
    maxX: collider.center.x + halfX,
    minZ: collider.center.z - halfZ,
    maxZ: collider.center.z + halfZ,
  };
}

/** Produces walkable waypoints for the local UI diagnostic using its latest detached geometry. */
export function constructionApproach(
  definition: WorldDefinition,
  player: WorldPosition,
  obstacles: readonly GroundRectangle[],
  targets: readonly BuildingView[],
  distance: (definition: WorldDefinition, point: WorldPosition, building: BuildingView) => number,
  reservedFootprint: readonly GroundRectangle[] = [],
): WorldPosition[] {
  const { origin, columns, rows, metresPerCell } = definition.grid;
  const x0 = origin.x + 0.5,
    z0 = origin.z + 0.5;
  const point = (x: number, z: number) => ({ x: x0 + x * 0.5, z: z0 + z * 0.5, y: 0 });
  const clear = (p: WorldPosition, rectangles = obstacles) =>
    !rectangles.some(
      ({ minX, maxX, minZ, maxZ }) =>
        p.x > minX - 0.39 && p.x < maxX + 0.39 && p.z > minZ - 0.39 && p.z < maxZ + 0.39,
    );
  const start = { x: Math.round((player.x - x0) * 2), z: Math.round((player.z - z0) * 2) };
  type Step = { x: number; z: number; previous?: Step };
  const queue: Step[] = [start];
  const visited = new Set<string>([`${start.x},${start.z}`]);
  for (const cursor of queue) {
    const positions = point(cursor.x, cursor.z);
    if (
      clear(positions) &&
      clear(positions, reservedFootprint) &&
      targets.every((target) => distance(definition, positions, target) <= 1.85)
    ) {
      const route: Step[] = [];
      for (let step: Step | undefined = cursor; step; step = step.previous) route.unshift(step);
      return route
        .filter(
          (step, i) =>
            i === route.length - 1 ||
            (i > 0 &&
              (step.x - route[i - 1].x !== route[i + 1].x - step.x ||
                step.z - route[i - 1].z !== route[i + 1].z - step.z)),
        )
        .map((step) => point(step.x, step.z));
    }
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const x = cursor.x + dx,
        z = cursor.z + dz;
      const key = `${x},${z}`;
      if (
        x < 0 ||
        z < 0 ||
        x > columns * metresPerCell * 2 - 2 ||
        z > rows * metresPerCell * 2 - 2 ||
        visited.has(key) ||
        !clear(point(x, z))
      )
        continue;
      visited.add(key);
      queue.push({ x, z, previous: cursor });
    }
  }
  throw new Error(
    'No reachable construction interaction at ' + JSON.stringify(targets.map((b) => b.cell)),
  );
}
