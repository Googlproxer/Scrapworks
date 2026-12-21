import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { GROUND_WEAR_CELLS, MAX_GROUND_WEAR } from '@contracts/ground-wear';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { chunkSurface, WORLD_CHUNK_METRES } from '@core/world-terrain';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

type WearCells = NonNullable<WorldView['groundWear']>[string];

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
  cells?: WearCells;
}

/** How strongly a wear value darkens the ground: faint first marks that deepen to bare earth. */
export function wearStrength(wear: number): number {
  if (wear <= 0) return 0;
  const share = Math.min(1, wear / MAX_GROUND_WEAR);
  return MIN_STRENGTH + (MAX_STRENGTH - MIN_STRENGTH) * share;
}

/** Fill one chunk's multiplier texels from its sparse wear cells; unworn texels are white. */
export function wearPixels(cells: WearCells, pixels: Uint8Array): void {
  pixels.fill(255);
  for (const [cell, wear] of Object.entries(cells)) {
    const offset = Number(cell) * 4;
    const strength = wearStrength(wear);
    pixels[offset] = Math.round(255 * (1 - strength * (1 - TRACK.r)));
    pixels[offset + 1] = Math.round(255 * (1 - strength * (1 - TRACK.g)));
    pixels[offset + 2] = Math.round(255 * (1 - strength * (1 - TRACK.b)));
  }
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
    for (const [key, overlay] of this.overlays)
      if (!chunks[key]) {
        this.release(overlay);
        this.overlays.delete(key);
      }
    for (const [key, cells] of Object.entries(chunks)) {
      const overlay = this.overlays.get(key) ?? this.create(key);
      if (!overlay || overlay.cells === cells) continue;
      overlay.cells = cells;
      wearPixels(cells, overlay.pixels);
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
      uvs[j] = surface.positions[i] / WORLD_CHUNK_METRES;
      uvs[j + 1] = surface.positions[i + 2] / WORLD_CHUNK_METRES;
    }
    const data = new VertexData();
    data.positions = surface.positions.map((value) => value * 100);
    data.indices = surface.indices;
    data.uvs = uvs;
    data.applyToMesh(mesh);
    const pixels = new Uint8Array(GROUND_WEAR_CELLS * GROUND_WEAR_CELLS * 4);
    const texture = RawTexture.CreateRGBATexture(
      pixels,
      GROUND_WEAR_CELLS,
      GROUND_WEAR_CELLS,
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
