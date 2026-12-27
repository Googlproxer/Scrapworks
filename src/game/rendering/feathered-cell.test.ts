import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Scene } from '@babylonjs/core/scene';
import { featheredCell } from '../../../art/shaders/protagonist-builtins/feathered-cell';

const requested: string[] = [];

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      public open(_method: string, url: string): void {
        requested.push(url);
        throw new Error('A shader was requested over the network.');
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

test('a material removed while its shader is prepared does not look for that shader online', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const mesh = CreateBox('box', {}, scene);
  const material = featheredCell('cell', scene, null, Color3.White(), 0.025, true);
  mesh.material = material;
  material.isReadyForSubMesh(mesh, mesh.subMeshes[0], false);
  expect(mesh.subMeshes[0].effect).not.toBeNull();

  mesh.dispose();
  material.dispose();
  // Shader preparation carries on after the current task.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(requested).toEqual([]);

  scene.dispose();
  engine.dispose();
});
