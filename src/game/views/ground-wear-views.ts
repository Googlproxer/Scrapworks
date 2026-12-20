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

/** Packed earth: darker and browner than any terrain paint, so a track reads at a glance. */
const TRACK = Color3.FromHexString('#5a4630');
/** Opacity of fully worn ground; fresh single marks stay faint but visible. */
const MAX_ALPHA = 0.82;
const MIN_ALPHA = 0.12;
/** Scene centimetres above the terrain surface, with a depth bias for the remainder. */
const LIFT = 2;

interface Overlay {
  readonly mesh: Mesh;
  readonly material: StandardMaterial;
  readonly texture: RawTexture;
  readonly pixels: Uint8Array;
  cells?: WearCells;
}

/** Texel alpha for a wear value: faint first marks that deepen to a bare earth track. */
export function wearAlpha(wear: number): number {
  if (wear <= 0) return 0;
  const share = Math.min(1, wear / MAX_GROUND_WEAR);
  return MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * share;
}

/** Fill one chunk's RGBA texels from its sparse wear cells. */
export function wearPixels(cells: WearCells, pixels: Uint8Array): void {
  pixels.fill(0);
  const r = Math.round(TRACK.r * 255),
    g = Math.round(TRACK.g * 255),
    b = Math.round(TRACK.b * 255);
  for (const [cell, wear] of Object.entries(cells)) {
    const offset = Number(cell) * 4;
    pixels[offset] = r;
    pixels[offset + 1] = g;
    pixels[offset + 2] = b;
    pixels[offset + 3] = Math.round(wearAlpha(wear) * 255);
  }
  // Colour the transparent texels too, so bilinear filtering never blends towards black.
  for (let offset = 0; offset < pixels.length; offset += 4)
    if (!pixels[offset + 3]) {
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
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
    mesh.receiveShadows = true;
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
    const normals: number[] = [];
    VertexData.ComputeNormals(data.positions, data.indices, normals);
    // The terrain's winding faces down in Babylon's convention; light the sheet from above.
    data.normals = normals.map((value) => -value);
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
    texture.hasAlpha = true;
    const material = new StandardMaterial(`ground-wear:${key}`, this.scene);
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    material.specularColor = Color3.Black();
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
