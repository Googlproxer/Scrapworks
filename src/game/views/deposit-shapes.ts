import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { ResourceId } from '@contracts/world';
import {
  copperNuggetLarge,
  copperNuggets,
  partsPileLarge,
  stoneChunksLarge,
  stoneChunksSmall,
  type ResourceModel,
} from '../../../art/world/kaykit-resource-bits-v1/runtime/models';

/** One KayKit model in a deposit, in centimetres and degrees. */
interface DepositPart {
  readonly model: ResourceModel;
  /** Its loose gears or stones take these in turn. */
  readonly colours: readonly string[];
  readonly scale: number | readonly [x: number, y: number, z: number];
  readonly at?: readonly [x: number, y: number, z: number];
  readonly turn?: number;
  /** Leans the model towards the way its turn faces. */
  readonly lean?: number;
}

const ROCK = ['#6f675c', '#7d7467', '#655d54'];
const DRY_GROUND = ['#75664f', '#806f56', '#6a5d49'];
const SILICA = ['#d3c094', '#c6b184', '#dccba3'];
const LITHIUM = ['#e6e1d3', '#d8d2c0', '#f0ece2'];
const TOURMALINE = ['#5fb8c4'];

const SHAPES: Readonly<Record<ResourceId, readonly DepositPart[]>> = {
  scrap: [
    {
      model: partsPileLarge,
      colours: ['#5c7284', '#9a5a38', '#c9b48a', '#4b6072', '#a9683f', '#70808b'],
      scale: 0.8,
    },
  ],
  coal: [{ model: stoneChunksLarge, colours: ['#353831', '#2c2f2b', '#41443c'], scale: 0.86 }],
  'iron-ore': [
    {
      model: stoneChunksSmall,
      colours: ['#8a5a44', '#774936', '#9c6048', '#6f675c'],
      scale: [1.28, 1.75, 1.6],
    },
  ],
  'copper-ore': [
    { model: stoneChunksSmall, colours: ROCK, scale: [1.15, 0.75, 1.45], turn: 90 },
    {
      model: copperNuggets,
      colours: ['#b87346', '#c97c48', '#a8653c'],
      scale: 1.35,
      at: [0, 6, 0],
    },
  ],
  silica: [
    { model: stoneChunksSmall, colours: SILICA, scale: [1.25, 0.55, 1.6] },
    { model: stoneChunksSmall, colours: SILICA, scale: [0.9, 0.7, 1.2], turn: 110 },
  ],
  'lithium-salt': [
    { model: copperNuggets, colours: LITHIUM, scale: [1.4, 0.4, 1.4] },
    { model: copperNuggets, colours: LITHIUM, scale: [1.3, 0.55, 1.3], turn: 100 },
  ],
  tourmaline: [
    { model: stoneChunksSmall, colours: ROCK, scale: [1.15, 0.5, 1.45] },
    { model: copperNuggetLarge, colours: TOURMALINE, scale: [0.75, 2.7, 0.75], at: [2, 0, 4] },
    ...[
      { turn: 20, size: 0.6, height: 2, lean: 20 },
      { turn: 110, size: 0.52, height: 1.5, lean: 30 },
      { turn: 200, size: 0.62, height: 1.8, lean: 24 },
      { turn: 285, size: 0.5, height: 1.35, lean: 32 },
    ].map(({ turn, size, height, lean }): DepositPart => ({
      model: copperNuggetLarge,
      colours: TOURMALINE,
      scale: [size, height, size],
      at: [Math.sin((turn * Math.PI) / 180) * 20, 0, Math.cos((turn * Math.PI) / 180) * 20],
      turn,
      lean,
    })),
  ],
};

/** Dried ground closes over a sealed deposit, with a little of the resource showing through. */
const sealed = (colours: readonly string[]): readonly DepositPart[] => [
  { model: stoneChunksLarge, colours: DRY_GROUND, scale: [0.84, 0.42, 0.9] },
  { model: copperNuggets, colours, scale: [0.95, 0.5, 0.95], at: [0, 22, 0], turn: 60 },
];

const SEALED: Readonly<Partial<Record<ResourceId, readonly DepositPart[]>>> = {
  silica: sealed(SILICA),
  'lithium-salt': sealed(LITHIUM),
};

/** A deposit's shape, standing on the ground around its centre, in scene centimetres. */
export function depositGeometry(kind: ResourceId, closed = false): VertexData {
  const data = {
    positions: [] as number[],
    normals: [] as number[],
    colors: [] as number[],
    indices: [] as number[],
  };
  for (const part of (closed && SEALED[kind]) || SHAPES[kind]) addPart(data, part);
  return Object.assign(new VertexData(), data);
}

function addPart(
  data: Record<'positions' | 'normals' | 'colors' | 'indices', number[]>,
  { model, colours, scale, at = [0, 0, 0], turn = 0, lean = 0 }: DepositPart,
): void {
  const [x, y, z] = typeof scale === 'number' ? [scale, scale, scale] : scale;
  const rotation = Matrix.RotationYawPitchRoll((turn * Math.PI) / 180, (lean * Math.PI) / 180, 0);
  // The pack's millimetres become scene centimetres.
  const shape = Matrix.Scaling(x / 10, y / 10, z / 10)
    .multiply(rotation)
    .multiply(Matrix.Translation(...at));
  const facing = Matrix.Scaling(1 / x, 1 / y, 1 / z).multiply(rotation);
  const palette = colours.map((colour) => Color3.FromHexString(colour));
  const first = data.positions.length / 3;
  for (const [index, piece] of model.pieces.entries()) {
    const offset = index * 3;
    data.positions.push(
      ...Vector3.TransformCoordinates(Vector3.FromArray(model.positions, offset), shape).asArray(),
    );
    data.normals.push(
      ...Vector3.TransformNormal(Vector3.FromArray(model.normals, offset), facing)
        .normalize()
        .asArray(),
    );
    const light = 0.7 + (model.shades[index] / 100) * 0.55;
    data.colors.push(...palette[piece % palette.length].scale(light).asArray(), 1);
  }
  data.indices.push(...model.indices.map((index) => first + index));
}
