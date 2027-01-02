/** Bake the selected CC0 KayKit resource models into compact deposit geometry. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

interface Gltf {
  nodes: Record<string, unknown>[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices: number; mode?: number }[];
  }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }[];
  bufferViews: { buffer: number; byteOffset?: number; byteStride?: number }[];
}

const SELECTED = [
  'Parts_Pile_Large',
  'Stone_Chunks_Large',
  'Stone_Chunks_Small',
  'Copper_Nuggets',
  'Copper_Nugget_Large',
] as const;
const ATLAS = 'resource_bits_texture.png';
/** The supplied archive, which stays outside the repository. */
const ARCHIVE_SHA256 = '7056f1310896a4612a67703fd6d5af389fcccdeb46df0a89e2322aa8e3bcfcf7';
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;

const root = path.resolve(import.meta.dirname, '../..');
const directory = path.join(root, 'art/world/kaykit-resource-bits-v1');
const source = path.join(directory, 'source');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

await fs.mkdir(path.join(directory, 'runtime'), { recursive: true });

const atlas = await sharp(path.join(source, ATLAS))
  .removeAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

/** The atlas paints each model with a dark to light gradient; only that shading is kept. */
function atlasShade(u: number, v: number): number {
  const { width, height, channels } = atlas.info;
  const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
  const at = (y * width + x) * channels;
  return 0.2126 * atlas.data[at] + 0.7152 * atlas.data[at + 1] + 0.0722 * atlas.data[at + 2];
}

/** Numbers the loose pieces of a pile, so that each gear or stone can have its own colour. */
function loosePieces(positions: readonly number[], indices: readonly number[]): number[] {
  const parent = positions.slice(0, positions.length / 3).map((_, index) => index);
  const find = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]];
    return index;
  };
  const corners = new Map<string, number>();
  for (const index of parent.keys()) {
    const key = positions.slice(index * 3, index * 3 + 3).join();
    const twin = corners.get(key);
    if (twin === undefined) corners.set(key, index);
    else parent[find(index)] = find(twin);
  }
  for (let at = 0; at < indices.length; at += 3)
    for (const other of [indices[at + 1], indices[at + 2]]) parent[find(other)] = find(indices[at]);
  const numbers = new Map<number, number>();
  return Array.from(parent.keys(), (index) => {
    const piece = find(index);
    if (!numbers.has(piece)) numbers.set(piece, numbers.size);
    return numbers.get(piece)!;
  });
}

const models = [];
const records = [];
for (const id of SELECTED) {
  const gltfBytes = await fs.readFile(path.join(source, `${id}.gltf`));
  const binary = await fs.readFile(path.join(source, `${id}.bin`));
  const gltf = JSON.parse(gltfBytes.toString('utf8')) as Gltf;
  const [primitive] = gltf.meshes[0].primitives;
  if (
    gltf.nodes.length !== 1 ||
    ['matrix', 'translation', 'rotation', 'scale'].some((key) => key in gltf.nodes[0]) ||
    gltf.meshes.length !== 1 ||
    gltf.meshes[0].primitives.length !== 1 ||
    (primitive.mode ?? 4) !== 4
  )
    throw new Error(`Expected one untransformed triangle mesh: ${id}`);

  const read = (index: number, type: string, components: number): number[] => {
    const accessor = gltf.accessors[index];
    const view = gltf.bufferViews[accessor.bufferView];
    if (
      accessor.type !== type ||
      view.buffer !== 0 ||
      ![FLOAT, UNSIGNED_SHORT].includes(accessor.componentType)
    )
      throw new Error(`Unsupported accessor: ${id}`);
    const size = accessor.componentType === FLOAT ? 4 : 2;
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = view.byteStride ?? components * size;
    return Array.from({ length: accessor.count * components }, (_, at) => {
      const offset = start + Math.floor(at / components) * stride + (at % components) * size;
      return size === 4 ? binary.readFloatLE(offset) : binary.readUInt16LE(offset);
    });
  };
  const positions = read(primitive.attributes['POSITION'], 'VEC3', 3);
  const normals = read(primitive.attributes['NORMAL'], 'VEC3', 3);
  const uvs = read(primitive.attributes['TEXCOORD_0'], 'VEC2', 2);
  const indices = read(primitive.indices, 'SCALAR', 1);
  const vertices = positions.length / 3;

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const [at, value] of positions.entries()) {
    min[at % 3] = Math.min(min[at % 3], value);
    max[at % 3] = Math.max(max[at % 3], value);
  }
  // Centre on the ground in whole millimetres. Reflecting Z converts glTF's right-handed axes to
  // Babylon's, whose front faces then need the original index order.
  for (let at = 0; at < positions.length; at += 3) {
    positions[at] = Math.round((positions[at] - (min[0] + max[0]) / 2) * 1000);
    positions[at + 1] = Math.round((positions[at + 1] - min[1]) * 1000);
    positions[at + 2] = Math.round(-(positions[at + 2] - (min[2] + max[2]) / 2) * 1000);
    normals[at + 2] *= -1;
  }
  const shades = Array.from({ length: vertices }, (_, at) =>
    atlasShade(uvs[at * 2], uvs[at * 2 + 1]),
  );
  const darkest = Math.min(...shades);
  const range = Math.max(...shades) - darkest || 1;
  const pieces = loosePieces(positions, indices);

  // Without texture coordinates many split vertices are equal again, so they are joined.
  const joined = new Map<string, number>();
  const data = {
    positions: [] as number[],
    normals: [] as number[],
    shades: [] as number[],
    pieces: [] as number[],
  };
  const remap = Array.from({ length: vertices }, (_, at) => {
    const position = positions.slice(at * 3, at * 3 + 3).map((value) => value + 0);
    const normal = normals.slice(at * 3, at * 3 + 3).map((value) => Math.round(value * 100) + 0);
    const shade = Math.round(((shades[at] - darkest) / range) * 20) * 5;
    const key = [...position, ...normal, shade].join();
    const existing = joined.get(key);
    if (existing !== undefined) return existing;
    const index = joined.size;
    joined.set(key, index);
    data.positions.push(...position);
    data.normals.push(...normal);
    data.shades.push(shade);
    data.pieces.push(pieces[at]);
    return index;
  });
  models.push({ id, ...data, indices: indices.map((index) => remap[index]) });
  records.push({
    id,
    sourceVertices: vertices,
    runtimeVertices: joined.size,
    triangles: indices.length / 3,
    pieces: Math.max(...pieces) + 1,
    gltfSha256: hash(gltfBytes),
    binarySha256: hash(binary),
  });
}

await fs.writeFile(
  path.join(directory, 'runtime/models.ts'),
  `// Generated by tools/art/prepare-kaykit-deposits.ts. Kay Lousberg, CC0; see ../README.md.
/** One pack model. Positions are millimetres, normals and shades are hundredths. */
export interface ResourceModel {
  readonly positions: readonly number[];
  readonly normals: readonly number[];
  /** How light the pack's own texture is at each vertex, from 0 to 100. */
  readonly shades: readonly number[];
  /** Which loose gear or stone each vertex belongs to. */
  readonly pieces: readonly number[];
  readonly indices: readonly number[];
}

${models
  .map(
    ({ id, ...model }) =>
      `export const ${id[0].toLowerCase()}${id.slice(1).replaceAll('_', '')}: ResourceModel = ${JSON.stringify(model)};\n`,
  )
  .join('')}`,
);
await fs.writeFile(
  path.join(directory, 'provenance.json'),
  JSON.stringify(
    {
      date: '2027-01-02',
      author: 'Kay Lousberg',
      pack: 'KayKit Resource Bits 1.0 FREE',
      source: 'https://kaylousberg.itch.io/resource-bits',
      licence: 'CC0; exact supplied notice in source/License.txt',
      archive: 'KayKit_ResourceBits_1.0_FREE.zip',
      archiveSha256: ARCHIVE_SHA256,
      preparation:
        'Mirror Z for Babylon LH, keeping topology and index order. Centre on the ground and round to millimetres. Keep the brightness of the texture atlas at each vertex, number the loose pieces, and join vertices that are equal without texture coordinates.',
      models: records,
    },
    null,
    2,
  ) + '\n',
);
console.table(records, ['id', 'sourceVertices', 'runtimeVertices', 'triangles', 'pieces']);
