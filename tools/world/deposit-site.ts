import type { DepositDefinition, WorldDefinition } from '../../src/contracts/world.ts';
import { terrainHeight, waterSurfaceAtTile } from '../../src/core/world-terrain.ts';
import { CONSTRUCTION_METRES_PER_CELL, worldToCell } from '../../src/core/world-grid.ts';

const CLEARANCE = CONSTRUCTION_METRES_PER_CELL;
const MAX_GRADE = Math.tan((10 * Math.PI) / 180);

/** Check the existing terrain under the whole reservation and one construction cell around it. */
export function assertDepositSite(definition: WorldDefinition, deposit: DepositDefinition): void {
  const { grid } = definition;
  const { metresPerCell: size, origin, columns, rows } = grid;
  const sideways = deposit.rotation % 2 !== 0;
  const width = (sideways ? deposit.footprint.depth : deposit.footprint.width) * size;
  const depth = (sideways ? deposit.footprint.width : deposit.footprint.depth) * size;
  const left = deposit.position.x - size / 2 - CLEARANCE;
  const bottom = deposit.position.z - size / 2 - CLEARANCE;
  const right = left + width + 2 * CLEARANCE;
  const top = bottom + depth + 2 * CLEARANCE;
  const reject = (reason: string): never => {
    throw new Error(
      `Deposit ${deposit.id} at (${deposit.position.x}, ${deposit.position.z}) ${reason}`,
    );
  };
  if (
    left < origin.x ||
    bottom < origin.z ||
    right > origin.x + columns * size ||
    top > origin.z + rows * size
  )
    reject('needs a full metre of ground clearance inside the world');

  const step = CONSTRUCTION_METRES_PER_CELL;
  for (let z = bottom; z < top; z += step)
    for (let x = left; x < right; x += step) {
      const a = terrainHeight(definition, x, z);
      const b = terrainHeight(definition, x + step, z);
      const c = terrainHeight(definition, x, z + step);
      const d = terrainHeight(definition, x + step, z + step);
      const tile = worldToCell(grid, { x: x + step / 2, y: 0, z: z + step / 2 })!;
      const source = waterSurfaceAtTile(definition, tile)?.source;
      if (source && (!source.terrainShore || Math.min(a, b, c, d) <= source.elevation))
        reject('needs dry ground across its footprint and clearance');
      const grade = Math.max(Math.hypot(b - a, d - b), Math.hypot(d - c, c - a)) / step;
      if (grade > MAX_GRADE)
        reject('needs ground no steeper than 10° across its footprint and clearance');
    }
}
