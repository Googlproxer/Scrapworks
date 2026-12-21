import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MAX_GROUND_WEAR } from '@contracts/ground-wear';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { testScenePorts } from '../../testing/game-ports';
import { GroundWearViews, wearPixels, wearStrength } from './ground-wear-views';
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
    const pixels = new Uint8Array(128 * 128 * 4);
    wearPixels({ '129': 50, '130': 100 }, pixels);
    // Unworn ground is multiplied by white; worn ground darkens with wear.
    expect([...pixels.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(pixels[129 * 4]).toBeLessThan(255);
    expect(pixels[130 * 4]).toBeLessThan(pixels[129 * 4]);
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
      view({ '1,1': { '0': 20 }, '0,1': { '5': 60 } });
      probe.update();
      const sheet = scene.getMeshByName('ground-wear:1,1')!;
      expect(sheet).toBeTruthy();
      expect(sheet.isPickable).toBe(false);
      expect(sheet.applyFog).toBe(false);
      // The sheet sits on the 6 m terrain, lifted a little, starting at the chunk's corner.
      expect(sheet.position.x).toBe(0);
      expect(sheet.getBoundingInfo().boundingBox.maximumWorld.y).toBeCloseTo(602);
      expect(scene.getMeshByName('ground-wear:0,1')).toBeTruthy();

      view({ '1,1': { '0': 40 } });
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
