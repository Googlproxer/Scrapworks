import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Scene } from '@babylonjs/core/scene';
import type { BuildingView } from '@contracts/world';
import { makeBuilding } from '@simulation/construction';
import { worldFixture } from '../../../tests/support/world-fixture';
import { BuildingBatches } from './building-batches';
import { CameraController } from './camera-controller';
import type { WorldFrame } from './world-frame';

const definition = worldFixture();
let engine: NullEngine, scene: Scene, batches: BuildingBatches;
let player: TransformNode, controller: CameraController;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  batches = new BuildingBatches(scene);
  const owner = new TransformNode('owner', scene);
  player = new TransformNode('player', scene);
  scene.activeCamera = new ArcRotateCamera(
    'camera',
    -Math.PI / 2,
    1.3,
    1200,
    Vector3.Zero(),
    scene,
  );
  controller = new CameraController(
    owner,
    player,
    { scriptOptions: {} } as WorldFrame,
    definition,
    batches,
  );
});
afterEach(() => {
  batches.dispose();
  scene.dispose();
  engine.dispose();
});

/** Stand the player just behind a building as the camera sees it. */
function behind(kind: BuildingView['buildingId']): BuildingView {
  const building = makeBuilding(definition, 'hiding', kind, { column: 6, row: 6 }, 0);
  batches.set(building);
  batches.flush();
  const { x, y, z } = building.position;
  const { width, depth } = building.footprint;
  player.position.set((x + (width - 1) / 2) * 100, y * 100, (z + depth / 2) * 100 + 30);
  return building;
}

const visibility = () => scene.getMeshByName('entity:hiding')?.visibility;

it('keeps the building in front of the player faded until the view is clear', () => {
  behind('item-storage');
  // Arriving frames the player at once; every later frame must leave the fade alone.
  const frames = Array.from({ length: 5 }, () => {
    controller.follow(0.016);
    return visibility();
  });
  expect(frames).toEqual([0.25, 0.25, 0.25, 0.25, 0.25]);

  player.position.x += 1000;
  controller.follow(10);
  controller.follow(10);
  expect(visibility()).toBeUndefined();
});

it('fades a building again after it changes, and lets go of one that is removed', () => {
  const building = behind('item-storage');
  controller.follow(0.016);
  batches.set({ ...building, rotation: 1 });
  batches.flush();
  controller.follow(0.016);
  controller.follow(0.016);
  expect(visibility()).toBe(0.25);
  batches.remove('hiding');
  controller.follow(0.016);
  expect(scene.meshes.some(({ name }) => name.startsWith('entity:'))).toBe(false);
});

it('never fades a low conveyor', () => {
  const pick = vi.spyOn(batches, 'pick');
  behind('conveyor');
  pick.mockReturnValue({ id: 'hiding', buildingId: 'conveyor', distance: 10 });
  controller.follow(0.016);
  expect(visibility()).toBeUndefined();
});
