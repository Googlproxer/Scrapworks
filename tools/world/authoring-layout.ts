import fs from 'node:fs/promises';
import { isResourceId, type ResourceId } from '../../src/contracts/world.ts';
import { assertTreeAreas, type TreeAreaSource } from '../../src/core/tree-areas.ts';
import type { MarkerData, MarkerNode } from './compile.ts';
import type { TerrainSource } from './terrain-source.ts';

interface Location {
  id: string;
  x: number;
  z: number;
}
interface DepositLocation extends Location {
  resource: ResourceId;
  quantity: number;
}
export interface AuthoredBasin extends Location {
  levelM: number;
}
export interface AuthoringLayout {
  worldId: string;
  sizeM: [number, number];
  spawn: Location;
  deposits: DepositLocation[];
  waterBodies?: AuthoredBasin[];
  /** Layouts saved before the tree brushes leave the scene's painted areas alone. */
  treeAreas?: TreeAreaSource;
}

const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);

const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export async function loadAuthoringLayout(
  file: string,
  source: Pick<TerrainSource, 'columns' | 'rows'>,
): Promise<AuthoringLayout> {
  const raw = asObject(JSON.parse(await fs.readFile(file, 'utf8')));
  const { worldId, sizeM, deposits, waterBodies, treeAreas } = raw;
  if (
    raw.format !== 'terrain-lab-layout' ||
    raw.version !== 1 ||
    !isId(worldId) ||
    !Array.isArray(sizeM) ||
    sizeM.length !== 2 ||
    sizeM[0] !== source.columns * 2 ||
    sizeM[1] !== source.rows * 2 ||
    !Array.isArray(deposits) ||
    deposits.length > 511
  ) {
    throw new Error(
      'Choose a Terrain Lab layout with the same dimensions as the imported heightfield',
    );
  }
  if (treeAreas !== undefined) assertTreeAreas(treeAreas, source.columns, source.rows);
  const ids = new Set<string>([worldId]);
  function location(value: unknown): Location {
    const { id, x, z } = asObject(value);
    if (
      !isId(id) ||
      ids.has(id) ||
      typeof x !== 'number' ||
      typeof z !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      x < 0 ||
      z < 0 ||
      x >= source.columns * 2 ||
      z >= source.rows * 2
    ) {
      throw new Error('Terrain Lab marker has a duplicate ID or a location outside the map');
    }
    ids.add(id);
    return { id, x, z };
  }
  function tileCentre(position: Location) {
    return position.x % 2 === 1 && position.z % 2 === 1;
  }
  const spawn = location(raw.spawn);
  return {
    worldId,
    sizeM: [sizeM[0], sizeM[1]],
    spawn,
    deposits: deposits.map((value) => {
      const position = location(value);
      const { resource, quantity } = asObject(value);
      if (
        !isResourceId(resource) ||
        typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        !tileCentre(position)
      ) {
        throw new Error(
          `Deposit ${position.id} needs a supported resource, a positive quantity and a 2 m tile centre`,
        );
      }
      return { ...position, resource, quantity };
    }),
    ...(waterBodies !== undefined && {
      waterBodies: readWaterBodies(waterBodies),
    }),
    ...(treeAreas !== undefined && {
      treeAreas: { columns: treeAreas.columns, rows: treeAreas.rows, runs: treeAreas.runs },
    }),
  };

  function readWaterBodies(value: unknown) {
    if (!Array.isArray(value) || value.length > 32)
      throw new Error('A Terrain Lab layout supports up to 32 water bodies');
    return value.map((entry) => {
      const position = location(entry);
      const { levelM } = asObject(entry);
      if (typeof levelM !== 'number' || !Number.isFinite(levelM) || !tileCentre(position))
        throw new Error(`Lake ${position.id} needs a finite level and a pin at a 2 m tile centre`);
      return { ...position, levelM };
    });
  }
}

export function createLayoutMarker(
  marker: MarkerData,
  position: number[],
  uniqueId: number,
): MarkerNode & { type: string; isEnabled: boolean } {
  return {
    id: marker.id,
    name: marker.id,
    uniqueId,
    type: 'TransformNode',
    isEnabled: true,
    position,
    rotation: [0, 0, 0],
    scaling: [1, 1, 1],
    metadata: { scrapworks: marker },
  };
}

export function defaultLayoutSettings(
  layout: AuthoringLayout,
  source: TerrainSource,
  nextId: () => number,
) {
  const { columns, rows } = source;
  return createLayoutMarker(
    {
      version: 1,
      kind: 'WorldSettings',
      id: layout.worldId,
      columns,
      rows,
      cellSizeCm: 200,
    },
    [-Math.floor(columns / 2) * 200, 0, -Math.floor(rows / 2) * 200],
    nextId(),
  );
}

/**
 * Part of the shipped map's identity, so importing the same map again keeps its saves. The game no
 * longer reads it: `src/content/deposit-collision.ts` says what a deposit blocks.
 */
export const DEPOSIT_COLLISION_CM = { shape: 'cylinder', radius: 25, height: 170 } as const;

export function layoutMarkers(layout: AuthoringLayout, origin: readonly number[]) {
  const position = ({ x, z }: Location) => [
    origin[0] + Math.round(x * 100),
    0,
    origin[2] + Math.round(z * 100),
  ];
  const spawn = { version: 1, id: layout.spawn.id, kind: 'PlayerSpawn' };
  return [
    { marker: spawn, position: position(layout.spawn) },
    ...layout.deposits.map((deposit) => ({
      marker: {
        version: 1,
        id: deposit.id,
        kind: 'Deposit',
        resource: deposit.resource,
        quantity: deposit.quantity,
        footprint: { width: 2, depth: 2 },
        collision: DEPOSIT_COLLISION_CM,
      },
      position: position(deposit),
    })),
  ];
}
