import type { BuildingView, DepositDefinition, WorldDefinition } from '@contracts/world';
import { cellCenter } from '@core/world-grid';
import { entityCollider } from '@core/world-collision';
import { depositCollider } from '@content/deposit-collision';
import type { NamedCollider } from './world-physics';
import { buildingColliders } from '@content/machinery-spatial';
import { waterTiles } from '@core/world-terrain';

/** Plain authored geometry and live occupancy; no native engine handles. */
export function staticColliders(
  definition: WorldDefinition,
  buildings: readonly BuildingView[],
  deposits: readonly DepositDefinition[],
): NamedCollider[] {
  const colliders: NamedCollider[] = definition.blockers.map((entity) => ({
    ...entityCollider(definition.grid, entity),
    source: 'entity',
    id: entity.id,
  }));
  for (const deposit of deposits)
    if (deposit.quantity > 0)
      colliders.push({
        ...depositCollider(definition.grid, deposit),
        source: 'entity',
        id: deposit.id,
      });
  for (const building of buildings)
    colliders.push(
      ...buildingColliders(building).map((collider, part) => ({
        ...collider,
        source: 'entity' as const,
        id: `${building.id}:part:${part}`,
      })),
    );
  if (definition.landscape) {
    const { metresPerCell } = definition.grid;
    for (const source of definition.landscape.water.filter((body) => !body.terrainShore))
      for (const run of source.runs) {
        const center = cellCenter(definition.grid, run);
        colliders.push({
          id: `water:${source.id}:${run.column},${run.row}`,
          source: 'terrain',
          shape: 'box',
          center: {
            x: center.x + ((run.length - 1) * metresPerCell) / 2,
            y: source.elevation - 1,
            z: center.z,
          },
          width: run.length * metresPerCell,
          depth: metresPerCell,
          height: 4,
        });
      }
    return colliders;
  }
  for (const tile of waterTiles(definition)) {
    colliders.push({
      id: `water:${tile.column}:${tile.row}`,
      source: 'terrain',
      shape: 'box',
      center: cellCenter(definition.grid, tile),
      width: definition.grid.metresPerCell,
      depth: definition.grid.metresPerCell,
      height: 1,
    });
  }
  return colliders;
}
