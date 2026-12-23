import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertWorldDefinition } from '../../src/contracts/world.ts';
import type { WorldDefinition } from '../../src/contracts/world.ts';
import {
  assertTreeAreas,
  TREE_AREA_METRES,
  treeCorridors,
  type TreeAreaSource,
} from '../../src/core/tree-areas.ts';
import { hasCode } from '../shared.ts';
import { terrainHeight, terrainWaterAt } from '../../src/core/world-terrain.ts';
import { cellCenter, constructionGrid, depositCell } from '../../src/core/world-grid.ts';
import { compileLandscape, type LakeOutline, type TerrainBrush } from './compile-landscape.ts';
import { assertDepositSite } from './deposit-site.ts';
import { assertTerrainSource, landscapeFromSource, type TerrainSource } from './terrain-source.ts';

export interface MarkerData {
  version: number;
  id: string;
  kind: string;
  columns?: number;
  rows?: number;
  cellSizeCm?: number;
  terrainId?: string;
  terrainCells?: { column: number; row: number; terrainId: string }[];
  defaultElevationCm?: number;
  elevationSpacingCm?: number;
  terrainSource?: string;
  radiusCm?: readonly [number, number];
  outlineCm?: readonly (readonly [number, number])[];
  basinDepthCm?: number;
  resource?: string;
  quantity?: number;
  footprint?: { width: number; depth: number };
  /** Editor centimetres; compilation converts dimensions once to gameplay metres. */
  collision?:
    | { shape: 'box'; width: number; height: number; depth: number }
    | { shape: 'cylinder'; radius: number; height: number };
  motion?: 'dynamic' | 'kinematic';
  mass?: number;
  travel?: { axis: 'x' | 'z'; distance: number; periodTicks: number };
}

export interface MarkerNode {
  id?: string | number;
  uniqueId?: string | number;
  name?: string;
  parentId?: string | number;
  position?: number[];
  scaling?: number[];
  rotation?: number[];
  rotationQuaternion?: number[];
  metadata?: {
    parentId?: string | number;
    scrapworks?: MarkerData;
    /** On the WorldSettings node: painted tree density, and routes that trees keep clear of. */
    treeAreas?: TreeAreaSource;
    treeCorridorsCm?: unknown;
    scripts?: { key: string; enabled: boolean; debugOnly?: boolean }[];
  };
}

export type FixtureMarker = MarkerNode & {
  position: number[];
  metadata: NonNullable<MarkerNode['metadata']> & { scrapworks: MarkerData };
};

const near = (a: number, b = 0) => Math.abs(a - b) < 1e-6;

const finiteVector = (value: unknown, fallback: number[], label: string): number[] => {
  const vector = value ?? fallback;
  if (!Array.isArray(vector) || vector.length !== fallback.length || !vector.every(Number.isFinite))
    throw new Error(`${label}: expected ${fallback.length} finite values`);
  return vector;
};

export function markerTransforms(nodes: readonly MarkerNode[]) {
  const byId = new Map<string | number, MarkerNode>();
  for (const node of nodes) {
    if (node.id != null) byId.set(node.id, node);
    if (node.uniqueId != null) byId.set(node.uniqueId, node);
  }

  const transform = (
    node: MarkerNode,
    visited = new Set<MarkerNode>(),
  ): { position: number[]; quarter: number } => {
    if (visited.has(node)) throw new Error(`Marker hierarchy cycle at ${node.name ?? node.id}`);
    visited.add(node);
    const position = finiteVector(node.position, [0, 0, 0], 'Marker position');
    const scaling = finiteVector(node.scaling, [1, 1, 1], 'Marker scaling');
    if (!scaling.every((value) => near(value, 1)))
      throw new Error('Marker hierarchy must use unit scale');
    let yaw;
    if (node.rotationQuaternion) {
      const [qx, qy, qz, qw] = finiteVector(
        node.rotationQuaternion,
        [0, 0, 0, 1],
        'Marker quaternion',
      );
      if (!near(qx) || !near(qz) || !near(Math.hypot(qx, qy, qz, qw), 1))
        throw new Error('Marker quaternion must be a unit Y rotation');
      yaw = 2 * Math.atan2(qy, qw);
    } else {
      const rotation = finiteVector(node.rotation, [0, 0, 0], 'Marker rotation');
      if (!near(rotation[0]) || !near(rotation[2]))
        throw new Error('Markers must remain on the flat X/Z plane');
      yaw = rotation[1];
    }
    const quarter = yaw / (Math.PI / 2);
    if (!near(quarter, Math.round(quarter)))
      throw new Error('Marker rotations must use quarter turns');
    const parentId = node.metadata?.parentId ?? node.parentId;
    if (parentId == null) return { position, quarter: Math.round(quarter) };
    const parent = byId.get(parentId);
    if (!parent) throw new Error(`Missing marker parent ${parentId}`);
    const inherited = transform(parent, visited);
    const angle = (inherited.quarter * Math.PI) / 2;
    const [x, y, z] = position;
    return {
      position: [
        inherited.position[0] + x * Math.cos(angle) + z * Math.sin(angle),
        inherited.position[1] + y,
        inherited.position[2] - x * Math.sin(angle) + z * Math.cos(angle),
      ],
      quarter: inherited.quarter + Math.round(quarter),
    };
  };
  return transform;
}

/** Reads only saved JSON. Attached presentation scripts are never imported or executed. */
export function compileMarkers(
  nodes: readonly MarkerNode[],
  importedTerrain?: TerrainSource,
): WorldDefinition {
  const transform = markerTransforms(nodes);

  const markers = nodes.filter((node): node is FixtureMarker => !!node.metadata?.scrapworks);
  const settings = markers.filter((node) => node.metadata.scrapworks.kind === 'WorldSettings');
  const spawns = markers.filter((node) => node.metadata.scrapworks.kind === 'PlayerSpawn');
  if (settings.length !== 1 || spawns.length !== 1)
    throw new Error('Game requires exactly one WorldSettings and PlayerSpawn marker');
  const ids = new Set();
  for (const node of markers) {
    const marker = node.metadata.scrapworks;
    if (marker.version !== 1) throw new Error('Unsupported world marker version');
    if (
      ![
        'WorldSettings',
        'PlayerSpawn',
        'Deposit',
        'Blocker',
        'PhysicsBody',
        'TerrainRelief',
        'TerrainPad',
        'WaterOutline',
      ].includes(marker.kind)
    )
      throw new Error(`Unsupported marker kind ${marker.kind}`);
    if (typeof marker.id !== 'string' || !marker.id || ids.has(marker.id))
      throw new Error('Duplicate or missing world marker ID');
    ids.add(marker.id);
  }
  const settingsTransform = transform(settings[0]);
  if (((settingsTransform.quarter % 4) + 4) % 4 !== 0 || !near(settingsTransform.position[1]))
    throw new Error('WorldSettings must define an unrotated ground origin');
  const metadata = settings[0].metadata.scrapworks as MarkerData & {
    columns: number;
    rows: number;
    cellSizeCm: number;
    terrainId: string;
  };

  const toMetres = (node: MarkerNode) => {
    const values = transform(node).position.map((value) => {
      const metres = value / 100;
      return Math.abs(metres) < 1e-10 ? 0 : Number(metres.toFixed(9));
    });
    return { x: values[0], y: values[1], z: values[2] };
  };

  if (
    !Number.isInteger(metadata.columns) ||
    !Number.isInteger(metadata.rows) ||
    metadata.columns < 1 ||
    metadata.rows < 1 ||
    metadata.columns > 1000 ||
    metadata.rows > 1000
  )
    throw new Error('Invalid authored grid dimensions');

  const grid = {
    origin: { x: settingsTransform.position[0] / 100, z: settingsTransform.position[2] / 100 },
    columns: metadata.columns,
    rows: metadata.rows,
    metresPerCell: metadata.cellSizeCm / 100,
  };
  const brushes: TerrainBrush[] = [];
  const lakes: LakeOutline[] = [];
  for (const node of markers) {
    const data = node.metadata.scrapworks;
    if (data.kind === 'TerrainRelief' || data.kind === 'TerrainPad') {
      const [x, z] = finiteVector(data.radiusCm, [0, 0], 'Terrain radius');
      if (x <= 0 || z <= 0 || transform(node).quarter % 4 !== 0)
        throw new Error('Invalid terrain brush');
      brushes.push({ ...toMetres(node), radius: [x / 100, z / 100], kind: data.kind });
    } else if (data.kind === 'WaterOutline') {
      const { x, y, z } = toMetres(node);
      if (
        !Array.isArray(data.outlineCm) ||
        data.outlineCm.length < 3 ||
        transform(node).quarter % 4 !== 0
      )
        throw new Error('Invalid water outline');
      const points = data.outlineCm.map((point) => {
        const [a, b] = finiteVector(point, [0, 0], 'Water vertex');
        return [x + a / 100, z + b / 100] as const;
      });
      lakes.push({
        id: data.id,
        elevation: y,
        points,
        ...(data.basinDepthCm === undefined ? {} : { depth: data.basinDepthCm / 100 }),
      });
    }
  }
  if ((metadata.terrainSource !== undefined) !== (importedTerrain !== undefined))
    throw new Error('WorldSettings terrainSource must name the supplied terrain file');
  if (importedTerrain && (brushes.length || lakes.length))
    throw new Error(
      'Imported terrain already defines heights and water. Remove TerrainRelief, TerrainPad and WaterOutline markers.',
    );
  if (
    importedTerrain &&
    metadata.elevationSpacingCm !== undefined &&
    metadata.elevationSpacingCm !== 200
  )
    throw new Error('WorldSettings elevationSpacingCm must be 200 for imported terrain');

  const landscape = importedTerrain
    ? landscapeFromSource(importedTerrain, grid)
    : metadata.defaultElevationCm === undefined
      ? undefined
      : compileLandscape(
          grid,
          metadata.defaultElevationCm / 100,
          brushes,
          lakes,
          (metadata.elevationSpacingCm ?? 200) / 100,
        );
  if (!landscape && (brushes.length || lakes.length))
    throw new Error('Terrain markers require a landscape');
  if (landscape && metadata.terrainCells?.length)
    throw new Error('Use water outlines for landscape worlds');

  const entity = (node: FixtureMarker) => ({
    id: node.metadata.scrapworks.id,
    position: toMetres(node),
    footprint: node.metadata.scrapworks.footprint,
    rotation: ((transform(node).quarter % 4) + 4) % 4,
    ...(node.metadata.scrapworks.collision !== undefined
      ? {
          collision: Object.fromEntries(
            Object.entries(node.metadata.scrapworks.collision).map(([key, value]) => [
              key,
              typeof value === 'number' ? value / 100 : value,
            ]),
          ),
        }
      : {}),
  });

  const terrain: string[] = landscape
    ? []
    : Array<string>(metadata.columns * metadata.rows).fill(metadata.terrainId);
  const terrainCells = metadata.terrainCells ?? [];
  if (!Array.isArray(terrainCells)) throw new Error('Invalid authored terrain cells');
  const changed = new Set<number>();
  for (const cell of terrainCells) {
    if (
      !Number.isSafeInteger(cell.column) ||
      !Number.isSafeInteger(cell.row) ||
      cell.column < 0 ||
      cell.row < 0 ||
      cell.column >= metadata.columns ||
      cell.row >= metadata.rows ||
      !['soil', 'rock', 'grass', 'water'].includes(cell.terrainId)
    )
      throw new Error('Invalid authored terrain cell');
    const index = cell.row * metadata.columns + cell.column;
    if (changed.has(index)) throw new Error('Duplicate authored terrain cell');
    changed.add(index);
    terrain[index] = cell.terrainId;
  }
  const { treeAreas: areas, treeCorridorsCm } = settings[0].metadata;
  const tiles = (cells: number) => (cells * grid.metresPerCell) / TREE_AREA_METRES;
  if (areas !== undefined) assertTreeAreas(areas, tiles(grid.columns), tiles(grid.rows));
  const corridors = treeCorridorsCm === undefined ? undefined : treeCorridors(treeCorridorsCm);

  const definition = {
    version: landscape ? 2 : 1,
    id: metadata.id,
    grid,
    terrain,
    ...(landscape ? { landscape } : {}),
    spawn: toMetres(spawns[0]),
    deposits: markers
      .filter((node) => node.metadata.scrapworks.kind === 'Deposit')
      .map((node) => ({
        ...entity(node),
        kind: node.metadata.scrapworks.resource,
        quantity: node.metadata.scrapworks.quantity,
      })),
    blockers: markers.filter((node) => node.metadata.scrapworks.kind === 'Blocker').map(entity),
    ...(!markers.some((node) => node.metadata.scrapworks.kind === 'PhysicsBody')
      ? {}
      : {
          bodies: markers
            .filter((node) => node.metadata.scrapworks.kind === 'PhysicsBody')
            .map((node) => ({
              id: node.metadata.scrapworks.id,
              position: toMetres(node),
              rotation: ((transform(node).quarter % 4) + 4) % 4,
              collision: entity(node).collision,
              motion: node.metadata.scrapworks.motion,
              mass: node.metadata.scrapworks.mass,
              ...(node.metadata.scrapworks.travel
                ? {
                    travel: {
                      ...node.metadata.scrapworks.travel,
                      distance: node.metadata.scrapworks.travel.distance / 100,
                    },
                  }
                : {}),
            })),
        }),
    ...(areas || corridors
      ? { trees: { ...(corridors ? { corridors } : {}), ...(areas ? { areas } : {}) } }
      : {}),
  };
  assertWorldDefinition(definition);
  if (landscape) {
    const construction = constructionGrid(definition.grid);
    for (const deposit of definition.deposits) {
      assertDepositSite(definition, deposit);
      const centre = cellCenter(construction, depositCell(definition.grid, deposit)!);
      deposit.position.y += terrainHeight(definition, centre.x, centre.z);
    }
    for (const item of [...definition.blockers, ...(definition.bodies ?? [])])
      item.position.y += terrainHeight(definition, item.position.x, item.position.z);
    const { x, z } = definition.spawn;
    if (importedTerrain && terrainWaterAt(definition, x, z))
      throw new Error('PlayerSpawn must be on dry ground when using imported terrain');
    definition.spawn.y += terrainHeight(definition, x, z);
    assertWorldDefinition(definition);
  }
  return definition;
}

export async function compileWorld(sceneDirectory: string | URL): Promise<WorldDefinition> {
  if (sceneDirectory instanceof URL) sceneDirectory = fileURLToPath(sceneDirectory);
  const nodes: MarkerNode[] = [];
  for (const folder of ['nodes', 'meshes']) {
    const names = await fs.readdir(path.join(sceneDirectory, folder)).catch((error) => {
      if (hasCode(error, 'ENOENT')) return [];
      throw error;
    });
    for (const name of names.sort()) {
      if (!name.endsWith('.json')) continue;
      const value: MarkerNode & { meshes?: MarkerNode[]; transformNodes?: MarkerNode[] } =
        JSON.parse(await fs.readFile(path.join(sceneDirectory, folder, name), 'utf8'));
      if (folder === 'nodes') nodes.push(value);
      else nodes.push(...(value.meshes ?? []), ...(value.transformNodes ?? []));
    }
  }
  const worldSettings = nodes.find((node) => node.metadata?.scrapworks?.kind === 'WorldSettings');
  const reference = worldSettings?.metadata?.scrapworks?.terrainSource;
  if (reference === undefined) return compileMarkers(nodes);
  if (
    typeof reference !== 'string' ||
    !reference.endsWith('.json') ||
    path.isAbsolute(reference) ||
    /[:\\]/.test(reference) ||
    reference.split('/').includes('..')
  )
    throw new Error('WorldSettings terrainSource must be a relative JSON path within the scene');
  const directory = await fs.realpath(sceneDirectory);
  const file = await fs.realpath(path.resolve(directory, reference));
  const relative = path.relative(directory, file);
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  )
    throw new Error('WorldSettings terrainSource points outside the scene');
  const source: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
  assertTerrainSource(source);
  return compileMarkers(nodes, source);
}
