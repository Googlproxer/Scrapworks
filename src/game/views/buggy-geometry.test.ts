import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buggyGeometry, buggyMaterials } from './buggy-geometry';

test('the hub bars lie flat on the outer faces and the steering column meets its wheel', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const { root } = buggyGeometry(scene, 'b', buggyMaterials(scene));
  root.computeWorldMatrix(true);

  const across = (name: string) => {
    const mesh = scene.getMeshByName(`b:${name}`)!;
    mesh.computeWorldMatrix(true);
    const { minimumWorld, maximumWorld } = mesh.getBoundingInfo().boundingBox;
    // Distances from the buggy's centre line, whichever side the wheel is on.
    return [Math.abs(minimumWorld.x), Math.abs(maximumWorld.x)].sort((a, b) => a - b);
  };

  for (const wheel of [0, 1, 2, 3]) {
    const [, tyreFace] = across(`wheel-${wheel}`);
    const [, barFace] = across(`hub-cap-${wheel}`);
    assert(barFace > tyreFace, `wheel ${wheel} shows its bar`);
    assert(barFace - tyreFace < 5, `wheel ${wheel}'s bar does not stick out`);
  }

  // The steering column rises towards the driver and ends at the wheel.
  const column = scene.getMeshByName('b:steering-column')!;
  const top = Vector3.TransformCoordinates(new Vector3(0, 0, -20), column.computeWorldMatrix(true));
  const steeringWheel = scene.getMeshByName('b:steering-wheel')!.getAbsolutePosition();
  assert(Vector3.Distance(top, steeringWheel) < 5);
  engine.dispose();
});
