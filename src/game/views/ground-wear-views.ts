import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import {
  GROUND_WEAR_CELL_METRES,
  GROUND_WEAR_CELLS,
  MAX_GROUND_WEAR,
} from '@contracts/ground-wear';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { chunkSurface } from '@core/world-terrain';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

type WearChunks = NonNullable<WorldView['groundWear']>;
type WearCells = WearChunks[string];

/**
 * Texels along one side of a sheet: the chunk's own cells plus a one-cell border copied from its
 * neighbours. With the border, linear filtering blends across a chunk edge exactly as it does
 * inside a chunk, so a track's soft fringe carries on into the next sheet instead of stopping in a
 * hard step where each sheet clamps to its own last cell.
 */
export const WEAR_TEXELS = GROUND_WEAR_CELLS + 2;

/** The eight neighbours, then the chunk itself, as column and row offsets. */
const NEIGHBOURHOOD = [-1, 0, 1].flatMap((row) => [-1, 0, 1].map((column) => [column, row]));

/**
 * Packed earth as a multiplier on the lit terrain colour. Multiplying keeps the terrain's own
 * lighting and shadows, so neighbouring sheets can never shade differently at chunk edges.
 */
const TRACK = Color3.FromHexString('#8a7560');
/** Strength of fully worn ground; fresh single marks stay faint but visible. */
const MAX_STRENGTH = 0.85;
const MIN_STRENGTH = 0.12;
/** Scene centimetres above the terrain surface, with a depth bias for the remainder. */
const LIFT = 2;

interface Overlay {
  readonly mesh: Mesh;
  readonly material: StandardMaterial;
  readonly texture: RawTexture;
  readonly pixels: Uint8Array;
  /** The neighbourhood's cell records last drawn, compared by identity to skip unchanged sheets. */
  sources?: readonly (WearCells | undefined)[];
}

/** How strongly a wear value darkens the ground: faint first marks that deepen to bare earth. */
export function wearStrength(wear: number): number {
  if (wear <= 0) return 0;
  const share = Math.min(1, wear / MAX_GROUND_WEAR);
  return MIN_STRENGTH + (MAX_STRENGTH - MIN_STRENGTH) * share;
}

/** The texel a neighbour's cell fills in a sheet's bordered texture, or -1 when it falls outside. */
function borderTexel(column: number, row: number, cell: number): number {
  const x = (cell % GROUND_WEAR_CELLS) + column * GROUND_WEAR_CELLS + 1;
  const y = Math.floor(cell / GROUND_WEAR_CELLS) + row * GROUND_WEAR_CELLS + 1;
  if (x < 0 || y < 0 || x >= WEAR_TEXELS || y >= WEAR_TEXELS) return -1;
  return y * WEAR_TEXELS + x;
}

/** Whether a neighbour at this offset has worn cells along the edge it shares with the chunk. */
function reaches(cells: WearCells, column: number, row: number): boolean {
  for (const cell of Object.keys(cells))
    if (borderTexel(column, row, Number(cell)) >= 0) return true;
  return false;
}

function neighbour(key: string, column: number, row: number): string {
  const [x, y] = key.split(',').map(Number);
  return `${x + column},${y + row}`;
}

/**
 * Fill one chunk's bordered multiplier texels from the sparse wear cells of the chunk and its
 * neighbours; unworn texels are white.
 */
export function wearPixels(chunks: WearChunks, key: string, pixels: Uint8Array): void {
  pixels.fill(255);
  for (const [column, row] of NEIGHBOURHOOD) {
    const cells = chunks[neighbour(key, column, row)];
    if (!cells) continue;
    for (const [cell, wear] of Object.entries(cells)) {
      const texel = borderTexel(column, row, Number(cell));
      if (texel < 0) continue;
      const offset = texel * 4;
      const strength = wearStrength(wear);
      pixels[offset] = Math.round(255 * (1 - strength * (1 - TRACK.r)));
      pixels[offset + 1] = Math.round(255 * (1 - strength * (1 - TRACK.g)));
      pixels[offset + 2] = Math.round(255 * (1 - strength * (1 - TRACK.b)));
    }
  }
}

/**
 * The chunks that need a sheet: every worn chunk, and each neighbour whose border a worn edge
 * cell reaches, so the fringe of a track along a chunk edge is still drawn on the far side.
 */
export function wearSheets(chunks: WearChunks): Set<string> {
  const sheets = new Set<string>();
  for (const [key, cells] of Object.entries(chunks)) {
    sheets.add(key);
    for (const [column, row] of NEIGHBOURHOOD)
      if ((column || row) && reaches(cells, -column, -row)) sheets.add(neighbour(key, column, row));
  }
  return sheets;
}

/**
 * Vehicle tracks drawn over the landscape: one translucent sheet per worn 64 m chunk, built on
 * the same triangles as the terrain and textured from the simulation's 0.5 m wear cells.
 */
export class GroundWearViews extends PresentationBehavior {
  private readonly overlays = new Map<string, Overlay>();

  public constructor(
    private readonly owner: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly frame: WorldFrame,
  ) {
    super(owner, owner.getScene(), frame.scriptOptions, 'GroundWearViews');
  }

  protected override onUpdate(): void {
    const chunks = this.frame.view?.groundWear;
    if (!chunks || !this.definition.landscape) return;
    const sheets = wearSheets(chunks);
    for (const [key, overlay] of this.overlays)
      if (!sheets.has(key)) {
        this.release(overlay);
        this.overlays.delete(key);
      }
    for (const key of sheets) {
      const overlay = this.overlays.get(key) ?? this.create(key);
      if (!overlay) continue;
      const sources = NEIGHBOURHOOD.map(([column, row]) => chunks[neighbour(key, column, row)]);
      if (overlay.sources?.every((cells, index) => cells === sources[index])) continue;
      overlay.sources = sources;
      wearPixels(chunks, key, overlay.pixels);
      overlay.texture.update(overlay.pixels);
    }
  }

  private create(key: string): Overlay | undefined {
    const [column, row] = key.split(',').map(Number);
    const surface = chunkSurface(this.definition, { column, row });
    if (!surface) return undefined;
    const mesh = new Mesh(`ground-wear:${key}`, this.scene);
    mesh.parent = this.owner;
    mesh.isPickable = false;
    // The terrain beneath is already fogged. Fogging the multiplier too would tint every texel of
    // the sheet, unworn ones included, and darken whole chunks against their neighbours.
    mesh.applyFog = false;
    mesh.position.set(surface.x * 100, LIFT, surface.z * 100);
    const uvs = new Float32Array((surface.positions.length / 3) * 2);
    for (let i = 0, j = 0; i < surface.positions.length; i += 3, j += 2) {
      // Texel k + 1 is centred on cell k, one border texel in from the texture's edge.
      uvs[j] = (surface.positions[i] / GROUND_WEAR_CELL_METRES + 1) / WEAR_TEXELS;
      uvs[j + 1] = (surface.positions[i + 2] / GROUND_WEAR_CELL_METRES + 1) / WEAR_TEXELS;
    }
    const data = new VertexData();
    data.positions = surface.positions.map((value) => value * 100);
    data.indices = surface.indices;
    data.uvs = uvs;
    data.applyToMesh(mesh);
    const pixels = new Uint8Array(WEAR_TEXELS * WEAR_TEXELS * 4);
    const texture = RawTexture.CreateRGBATexture(
      pixels,
      WEAR_TEXELS,
      WEAR_TEXELS,
      this.scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
    );
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    const material = new StandardMaterial(`ground-wear:${key}`, this.scene);
    // Unlit multiply blend: the sheet only tints the terrain drawn beneath it.
    material.emissiveTexture = texture;
    material.diffuseColor = Color3.Black();
    material.disableLighting = true;
    material.alphaMode = Constants.ALPHA_MULTIPLY;
    material.needAlphaBlending = () => true;
    material.zOffset = -2;
    material.backFaceCulling = false;
    mesh.material = material;
    const overlay = { mesh, material, texture, pixels };
    this.overlays.set(key, overlay);
    return overlay;
  }

  private release(overlay: Overlay): void {
    overlay.mesh.dispose();
    overlay.material.dispose();
    overlay.texture.dispose();
  }

  protected override onDestroy(): void {
    for (const overlay of this.overlays.values()) this.release(overlay);
    this.overlays.clear();
  }
}
