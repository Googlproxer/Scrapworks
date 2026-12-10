import type {
  AuthoredWater,
  ChunkCoordinate,
  ElevationChunk,
  GridCell,
  WorldDefinition,
} from '../contracts/world.ts';

export const WORLD_CHUNK_METRES = 64;

export const MAX_WADING_DEPTH = 0.45;

export function worldChunkKey({ column, row }: ChunkCoordinate): string {
  return `${column},${row}`;
}

/** Spatial addresses have no dependency on the width of the world or on residency. */
export function chunkAt(x: number, z: number, origin: { x: number; z: number }): ChunkCoordinate {
  return {
    column: Math.floor((x - origin.x) / WORLD_CHUNK_METRES),
    row: Math.floor((z - origin.z) / WORLD_CHUNK_METRES),
  };
}

interface TerrainIndex {
  elevation: ReadonlyMap<string, ElevationChunk>;
  water: ReadonlyMap<string, AuthoredWater>;
}

const indexes = new WeakMap<WorldDefinition, TerrainIndex>();

function terrainIndex(definition: WorldDefinition): TerrainIndex {
  const existing = indexes.get(definition);
  if (existing) return existing;
  const elevation = new Map<string, ElevationChunk>();
  const water = new Map<string, AuthoredWater>();
  for (const patch of definition.landscape?.elevation ?? [])
    elevation.set(worldChunkKey(patch), patch);
  for (const source of definition.landscape?.water ?? [])
    for (const run of source.runs)
      for (let column = run.column; column < run.column + run.length; column++)
        water.set(worldChunkKey({ column, row: run.row }), source);
  const index = { elevation, water };
  indexes.set(definition, index);
  return index;
}

export function terrainTile(
  definition: WorldDefinition,
  { column, row }: GridCell,
): string | undefined {
  if (column < 0 || row < 0 || column >= definition.grid.columns || row >= definition.grid.rows)
    return undefined;
  return definition.landscape
    ? waterAtTile(definition, { column, row })
      ? 'water'
      : 'soil'
    : definition.terrain[row * definition.grid.columns + column];
}

export function waterAtTile(
  definition: WorldDefinition,
  tile: GridCell,
): AuthoredWater | undefined {
  return terrainIndex(definition).water.get(worldChunkKey(tile));
}

const surfaceNeighbours = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/** Extend a banked water surface under land. Sample its colour at the nearest gameplay water tile. */
export function waterSurfaceAtTile(definition: WorldDefinition, tile: GridCell) {
  const { columns, rows } = definition.grid;
  if (tile.column < 0 || tile.row < 0 || tile.column >= columns || tile.row >= rows)
    return undefined;
  const { water } = terrainIndex(definition);
  const ownSource = water.get(worldChunkKey(tile));
  if (ownSource) return { source: ownSource, sample: tile };
  for (const [dx, dz] of surfaceNeighbours) {
    const sample = { column: tile.column + dx, row: tile.row + dz };
    const source = water.get(worldChunkKey(sample));
    if (source?.terrainShore) return { source, sample };
  }
  return undefined;
}

/** The visual water surface and terrain give the physical depth at a world point. */
export function terrainWaterAt(definition: WorldDefinition, x: number, z: number) {
  if (!definition.landscape) return undefined;
  const { origin, metresPerCell } = definition.grid;
  const tile = {
    column: Math.floor((x - origin.x) / metresPerCell),
    row: Math.floor((z - origin.z) / metresPerCell),
  };
  const source = waterSurfaceAtTile(definition, tile)?.source;
  if (!source?.terrainShore) return undefined;
  const depth = source.elevation - terrainHeight(definition, x, z);
  return depth > 0.00001 ? { source, depth } : undefined;
}

export function* waterTiles(definition: WorldDefinition): IterableIterator<GridCell> {
  if (definition.landscape) {
    for (const source of definition.landscape.water)
      for (const { column, row, length } of source.runs)
        for (let x = column; x < column + length; x++) yield { column: x, row };
    return;
  }
  const { columns } = definition.grid;
  for (const [index, tile] of definition.terrain.entries())
    if (tile === 'water') yield { column: index % columns, row: Math.floor(index / columns) };
}

/** Query the same diagonal and triangle planes used by both terrain meshes. */
export function terrainHeight(definition: WorldDefinition, x: number, z: number): number {
  const landscape = definition.landscape;
  if (!landscape) return 0;
  const { origin, metresPerCell } = definition.grid;
  const spacing = landscape.elevationSpacing;
  const quads = WORLD_CHUNK_METRES / spacing;
  const columns = (definition.grid.columns * metresPerCell) / spacing;
  const rows = (definition.grid.rows * metresPerCell) / spacing;
  const u = Math.max(0, Math.min(columns, (x - origin.x) / spacing));
  const v = Math.max(0, Math.min(rows, (z - origin.z) / spacing));
  const column = Math.min(Math.floor(u), columns - 1);
  const row = Math.min(Math.floor(v), rows - 1);
  const patchColumn = Math.floor(column / quads);
  const patchRow = Math.floor(row / quads);
  const patch = terrainIndex(definition).elevation.get(
    worldChunkKey({ column: patchColumn, row: patchRow }),
  );
  if (!patch) return landscape.defaultElevation;
  const stride = patch.columns + 1;
  const a = (row - patchRow * quads) * stride + column - patchColumn * quads;
  const h00 = patch.heights[a],
    h11 = patch.heights[a + stride + 1];
  const dx = u - column,
    dz = v - row;
  return dx >= dz
    ? h00 + (patch.heights[a + 1] - h00) * dx + (h11 - patch.heights[a + 1]) * dz
    : h00 + (patch.heights[a + stride] - h00) * dz + (h11 - patch.heights[a + stride]) * dx;
}

/** Render and physics use the same vertices and triangle winding, in local metres. */
export function chunkSurface(definition: WorldDefinition, coordinate: ChunkCoordinate) {
  const { grid } = definition;
  const spacing = definition.landscape?.elevationSpacing;
  if (!spacing) return undefined;
  const quads = WORLD_CHUNK_METRES / spacing;
  const firstColumn = coordinate.column * quads;
  const firstRow = coordinate.row * quads;
  const columns = Math.min(quads, (grid.columns * grid.metresPerCell) / spacing - firstColumn);
  const rows = Math.min(quads, (grid.rows * grid.metresPerCell) / spacing - firstRow);
  if (firstColumn < 0 || firstRow < 0 || columns <= 0 || rows <= 0) return undefined;
  const x = grid.origin.x + firstColumn * spacing;
  const z = grid.origin.z + firstRow * spacing;
  const stride = columns + 1;
  const positions = new Float32Array(stride * (rows + 1) * 3);
  const indices = new Uint32Array(columns * rows * 6);
  let vertex = 0;
  let face = 0;
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const dx = column * spacing,
        dz = row * spacing;
      positions[vertex++] = dx;
      positions[vertex++] = terrainHeight(definition, x + dx, z + dz);
      positions[vertex++] = dz;
      if (column === columns || row === rows) continue;
      const a = row * stride + column;
      indices.set([a, a + stride + 1, a + 1, a, a + stride, a + stride + 1], face);
      face += 6;
    }
  }
  return { x, z, positions, indices };
}
