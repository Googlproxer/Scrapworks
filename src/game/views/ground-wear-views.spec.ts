import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MAX_GROUND_WEAR } from '@contracts/ground-wear';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { testScenePorts } from '../../testing/game-ports';
import {
  GroundWearViews,
  WEAR_TEXELS,
  wearPixels,
  wearSheets,
  wearStrength,
} from './ground-wear-views';
import { WorldFrame } from './world-frame';

class Probe extends GroundWearViews {
  public update(): void {
    super.onUpdate();
  }
}

const definition = {
  version: 2,
  id: 'tracks',
  grid: { origin: { x: -64, z: -64 }, columns: 64, rows: 64, metresPerCell: 2 },
  landscape: { defaultElevation: 6, elevation: [], elevationSpacing: 2, water: [] },
  terrain: [],
  spawn: { x: 0, y: 6, z: 0 },
  deposits: [],
  blockers: [],
} as unknown as WorldDefinition;

describe('Ground wear presentation', () => {
  it('fades in from faint first marks to bare earth', () => {
    expect(wearStrength(0)).toBe(0);
    expect(wearStrength(10)).toBeGreaterThan(0.1);
    expect(wearStrength(10)).toBeLessThan(wearStrength(50));
    expect(wearStrength(MAX_GROUND_WEAR)).toBeCloseTo(wearStrength(MAX_GROUND_WEAR * 2));
    const pixels = new Uint8Array(WEAR_TEXELS * WEAR_TEXELS * 4);
    wearPixels({ '1,1': { '129': 50, '130': 100 } }, '1,1', pixels);

    // Cell (1, 1) sits one border texel in; unworn ground is multiplied by white.
    const texel = (x: number, y: number) => pixels[(y * WEAR_TEXELS + x) * 4];

    expect([...pixels.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(texel(2, 2)).toBeLessThan(255);
    expect(texel(3, 2)).toBeLessThan(texel(2, 2));
  });

  it('borrows a border of neighbouring cells so fringes blend across chunk edges', () => {
    const last = 127;
    const chunks = {
      // A mark on the east edge of chunk 1,1, the west edge of 2,1 and the far corner of 2,2.
      '1,1': { [String(64 * 128 + last)]: 30 },
      '2,1': { [String(64 * 128)]: 60 },
      '2,2': { '0': 90 },
    };
    const pixels = new Uint8Array(WEAR_TEXELS * WEAR_TEXELS * 4);

    const texel = (x: number, y: number) => pixels[(y * WEAR_TEXELS + x) * 4];

    wearPixels(chunks, '1,1', pixels);
    const own = texel(last + 1, 65),
      borrowed = texel(last + 2, 65);
    expect(own).toBeLessThan(255);
    expect(borrowed).toBeLessThan(own);
    expect(texel(last + 2, last + 2)).toBeLessThan(borrowed);

    // The neighbour's sheet sees the same pair from the other side.
    wearPixels(chunks, '2,1', pixels);
    expect(texel(0, 65)).toBe(own);
    expect(texel(1, 65)).toBe(borrowed);

    // A chunk with no wear of its own still gets a sheet when a worn edge cell reaches it.
    expect([...wearSheets(chunks)].sort()).toEqual(['1,1', '1,2', '2,1', '2,2']);
    expect([...wearSheets({ '1,1': { [String(64 * 128 + 64)]: 30 } })]).toEqual(['1,1']);
  });

  it('drapes one sheet per worn chunk over the terrain and releases faded chunks', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const frame = new WorldFrame(testScenePorts());
    frame.isCurrent = () => true;
    const probe = new Probe(new TransformNode('scripts', scene), definition, frame);

    const view = (groundWear: WorldView['groundWear']) =>
      (frame.view = { groundWear } as unknown as WorldView);

    try {
      const middle = String(64 * 128 + 64);
      view({ '1,1': { [middle]: 20 }, '0,1': { [middle]: 60 } });
      probe.update();
      const sheet = scene.getMeshByName('ground-wear:1,1')!;
      expect(sheet).toBeTruthy();
      expect(sheet.isPickable).toBe(false);
      expect(sheet.applyFog).toBe(false);
      // The sheet sits on the 6 m terrain, lifted a little, starting at the chunk's corner.
      expect(sheet.position.x).toBe(0);
      expect(sheet.getBoundingInfo().boundingBox.maximumWorld.y).toBeCloseTo(602);
      expect(scene.getMeshByName('ground-wear:0,1')).toBeTruthy();

      view({ '1,1': { [middle]: 40 } });
      probe.update();
      expect(scene.getMeshByName('ground-wear:0,1')).toBeNull();
      expect(scene.getMeshByName('ground-wear:1,1')).toBe(sheet);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
