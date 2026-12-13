import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { endianness } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { AuthoredWater, WorldDefinition } from '../../src/contracts/world.ts';
import { terrainHeight } from '../../src/core/world-terrain.ts';
import { assertTerrainSource, chunkElevation, type TerrainSource } from './terrain-source.ts';

const spacing = 2;
const maxCells = 1000;
const wetMaskValue = 32768;

interface OutputPort {
  readonly node: string;
  readonly port: string;
}

interface LakeInput extends OutputPort {
  readonly id: string;
  readonly levelM: number;
}

interface ImportProfile {
  readonly version: 1;
  readonly manifest: string;
  readonly height: OutputPort;
  readonly heightOffsetM: number;
  readonly lakes: readonly LakeInput[];
  readonly sceneMarkers?: string;
}

interface FileEntry extends OutputPort {
  readonly data: string;
  readonly format: string;
  readonly file: string;
}

interface BuildManifest {
  readonly generator: 'LibreTerrain';
  readonly app_version: string;
  readonly resolution: readonly [number, number];
  readonly world_size_m: readonly [number, number];
  readonly cell_size_m: readonly [number, number];
  readonly height_range_m: readonly [number, number];
  readonly orientation: string;
  readonly files: readonly FileEntry[];
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const pair = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every(finite);
const isPort = (value: unknown): value is OutputPort => {
  const output = value as Partial<OutputPort> | null;
  return (
    !!output &&
    typeof output.node === 'string' &&
    !!output.node &&
    typeof output.port === 'string' &&
    !!output.port
  );
};

function assertProfile(data: unknown): asserts data is ImportProfile {
  const profile = data as Partial<ImportProfile> | null;
  if (
    !profile ||
    profile.version !== 1 ||
    typeof profile.manifest !== 'string' ||
    !profile.manifest ||
    !finite(profile.heightOffsetM) ||
    !isPort(profile.height) ||
    !Array.isArray(profile.lakes)
  )
    throw new Error(
      'Expected a version 1 profile with manifest, height node and port, heightOffsetM, and lakes',
    );
  const ids = new Set<string>();
  for (const entry of profile.lakes as readonly Partial<LakeInput>[]) {
    const id = entry?.id;
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id) ||
      ids.has(id) ||
      !finite(entry.levelM) ||
      !isPort(entry)
    )
      throw new Error('Each lake needs a unique Scrapworks ID, a mask node and port, and a levelM');
    ids.add(id);
  }
  if (
    profile.sceneMarkers !== undefined &&
    (typeof profile.sceneMarkers !== 'string' || !profile.sceneMarkers.trim())
  )
    throw new Error('sceneMarkers must name a directory of saved Scrapworks marker JSON files');
}

function assertManifest(data: unknown): asserts data is BuildManifest {
  const manifest = data as Partial<BuildManifest> | null;
  if (
    !manifest ||
    manifest.generator !== 'LibreTerrain' ||
    typeof manifest.app_version !== 'string' ||
    !pair(manifest.resolution) ||
    !pair(manifest.world_size_m) ||
    !pair(manifest.cell_size_m) ||
    !pair(manifest.height_range_m) ||
    !Array.isArray(manifest.files) ||
    manifest.orientation !== 'row 0 = world Y 0, column 0 = world X 0'
  )
    throw new Error('Expected a LibreTerrain build.json with origin-first rows and columns');
  const [min, max] = manifest.height_range_m;
  if (max <= min) throw new Error('LibreTerrain height range must be increasing');
  for (const [axis, resolution] of manifest.resolution.entries()) {
    if (
      !Number.isInteger(resolution) ||
      resolution < 2 ||
      resolution > maxCells + 1 ||
      manifest.cell_size_m[axis] !== spacing ||
      manifest.world_size_m[axis] !== (resolution - 1) * spacing
    )
      throw new Error('Export one sample per 2 m plus the last edge sample (129 × 129 for 256 m)');
  }
}

async function readExport(
  manifest: BuildManifest,
  folder: string,
  selected: OutputPort,
  kind: 'heightfield' | 'mask',
  hash: ReturnType<typeof createHash>,
): Promise<Uint16Array> {
  const entries = manifest.files.filter(
    (entry) =>
      entry &&
      entry.node === selected.node &&
      entry.port === selected.port &&
      entry.data === kind &&
      entry.format === 'png16',
  );
  if (entries.length !== 1)
    throw new Error(`Expected one untiled PNG 16 ${kind} for ${selected.node}/${selected.port}`);
  const { file } = entries[0];
  if (typeof file !== 'string' || !file.endsWith('.png') || /[/:\\]/.test(file))
    throw new Error(`Invalid relative export filename for ${selected.node}/${selected.port}`);
  const content = await fs.readFile(path.join(folder, file));
  const [width, height] = manifest.resolution;
  const image = sharp(content, { limitInputPixels: width * height });
  const meta = await image.metadata();
  if (
    meta.format !== 'png' ||
    meta.bitsPerSample !== 16 ||
    meta.channels !== 1 ||
    meta.width !== width ||
    meta.height !== height
  )
    throw new Error(`${file} must be a ${width} × ${height} grayscale 16-bit PNG`);
  // An 8-bit greyscale colourspace would discard precision even with ushort raw output.
  const bytes = await image.toColourspace('grey16').raw({ depth: 'ushort' }).toBuffer();
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = endianness() === 'LE';
  hash.update(content);
  return Uint16Array.from({ length: width * height }, (_, i) =>
    data.getUint16(i * 2, littleEndian),
  );
}

function lakeTiles(
  world: WorldDefinition,
  mask: Uint16Array,
  lake: LakeInput,
  offset: number,
): AuthoredWater {
  const { columns, rows } = world.grid;
  const stride = columns + 1;
  const elevation = lake.levelM + offset;
  if (elevation < 0 || elevation > 80)
    throw new Error(`Lake ${lake.id} elevation must be in 0–80 m`);
  const wet = new Uint8Array(columns * rows);
  const runs: { column: number; row: number; length: number }[] = [];
  let count = 0;
  for (let row = 0; row < rows; row++) {
    let start: number | undefined;
    for (let column = 0; column <= columns; column++) {
      const at = row * stride + column;
      if (
        column < columns &&
        Math.max(mask[at], mask[at + 1], mask[at + stride], mask[at + stride + 1]) >=
          wetMaskValue &&
        terrainHeight(world, (column + 0.5) * spacing, (row + 0.5) * spacing) < elevation
      ) {
        wet[row * columns + column] = 1;
        count++;
        start ??= column;
      } else if (start !== undefined) {
        runs.push({ column: start, row, length: column - start });
        start = undefined;
      }
    }
  }
  if (!count) throw new Error(`Lake ${lake.id} has no submerged tiles at its specified level`);

  const first = wet.indexOf(1);
  const queue = [first];
  wet[first] = 2;
  for (let i = 0; i < queue.length; i++) {
    const index = queue[i];
    const column = index % columns;
    const adjacent = [index - columns, index + columns];
    if (column > 0) adjacent.push(index - 1);
    if (column < columns - 1) adjacent.push(index + 1);
    for (const neighbour of adjacent) {
      if (wet[neighbour] === 1) {
        wet[neighbour] = 2;
        queue.push(neighbour);
      }
    }
  }
  if (queue.length !== count)
    throw new Error(`Lake ${lake.id} is disconnected. Use one mask per body and check its height.`);
  return { id: lake.id, elevation, terrainShore: true, runs };
}

export async function loadLibreTerrainImport(profileFile: string): Promise<{
  source: TerrainSource;
  markerDirectory?: string;
}> {
  const profileBytes = await fs.readFile(profileFile);
  const profile: unknown = JSON.parse(profileBytes.toString('utf8'));
  assertProfile(profile);
  const manifestFile = path.resolve(path.dirname(profileFile), profile.manifest);
  const manifestBytes = await fs.readFile(manifestFile);
  const manifest: unknown = JSON.parse(manifestBytes.toString('utf8'));
  assertManifest(manifest);
  const folder = path.dirname(manifestFile);
  const hash = createHash('sha256').update(profileBytes).update(manifestBytes);
  const heights = await readExport(manifest, folder, profile.height, 'heightfield', hash);
  const [min, max] = manifest.height_range_m;
  const samples = Array.from(
    heights,
    (sample) => min + (sample / 65535) * (max - min) + profile.heightOffsetM,
  );
  if (samples.some((height) => height < 0 || height > 80))
    throw new Error(
      'Terrain exceeds the 0–80 m gameplay elevation range. Adjust heightOffsetM or the authored relief.',
    );
  const columns = manifest.resolution[0] - 1;
  const rows = manifest.resolution[1] - 1;
  const base = {
    elevationSpacing: spacing,
    defaultElevation: 0,
    elevation: chunkElevation(samples, columns, rows, spacing),
  };
  const dryWorld: WorldDefinition = {
    version: 2,
    id: 'libreterrain-import',
    grid: { columns, rows, metresPerCell: spacing, origin: { x: 0, z: 0 } },
    terrain: [],
    landscape: { ...base, water: [] },
    spawn: { x: 0, y: 0, z: 0 },
    deposits: [],
    blockers: [],
  };
  const water = [];
  for (const lake of profile.lakes) {
    const mask = await readExport(manifest, folder, lake, 'mask', hash);
    water.push(lakeTiles(dryWorld, mask, lake, profile.heightOffsetM));
  }
  const source: TerrainSource = {
    version: 1,
    columns,
    rows,
    landscape: { ...base, water },
    provenance: {
      generator: manifest.generator,
      appVersion: manifest.app_version,
      verticalOffsetM: profile.heightOffsetM,
      sourceHash: hash.digest('hex'),
    },
  };
  assertTerrainSource(source);
  return {
    source,
    markerDirectory:
      profile.sceneMarkers === undefined
        ? undefined
        : path.resolve(path.dirname(profileFile), profile.sceneMarkers),
  };
}

export async function convertLibreTerrain(profileFile: string): Promise<TerrainSource> {
  return (await loadLibreTerrainImport(profileFile)).source;
}
