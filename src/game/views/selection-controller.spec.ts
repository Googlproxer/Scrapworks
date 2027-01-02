import '@babylonjs/core/Culling/ray';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { WorldView } from '@contracts/world';
import { constructionGrid, worldToCell } from '@core/world-grid';
import { makeBuilding } from '@simulation/construction';
import { worldFixture } from '../../../tests/support/world-fixture';
import { testScenePorts } from '../../testing/game-ports';
import { SelectionController } from './selection-controller';
import { WorldFrame } from './world-frame';

class Probe extends SelectionController {
  public late(): void {
    super.onLateUpdate();
  }
}

describe('Selection cursor', () => {
  it('turns the cursor cell red in deconstruct mode and back afterwards', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    new FreeCamera('camera', new Vector3(0, 1000, 0), scene);
    const frame = new WorldFrame(testScenePorts());
    frame.isCurrent = () => true;
    frame.active = true;
    const probe = new Probe(new TransformNode('scripts', scene), worldFixture(), frame);
    const material = scene.getMaterialByName('selection') as StandardMaterial;
    try {
      probe.late();
      const normal = material.diffuseColor.clone();
      frame.deconstructing = true;
      probe.late();
      expect(material.diffuseColor.equals(Color3.FromHexString('#e8574a'))).toBe(true);
      expect(material.emissiveColor.equals(material.diffuseColor)).toBe(true);
      frame.deconstructing = false;
      probe.late();
      expect(material.diffuseColor.equals(normal)).toBe(true);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it('marks a deposit where it stands rather than at the corner of its footprint', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    new FreeCamera('camera', new Vector3(0, 1000, 0), scene);
    const definition = worldFixture();
    const deposit = {
      ...definition.deposits[0],
      position: { x: -3, y: 2, z: 1 },
      footprint: { width: 2, depth: 2 },
    };
    const frame = new WorldFrame({
      ...testScenePorts(),
      guidance: () => ({ kind: 'targets', markers: [{ entity: deposit.id }] }),
    });
    frame.isCurrent = () => true;
    frame.active = true;
    frame.view = { buildings: [], deposits: [deposit] } as unknown as WorldView;
    const probe = new Probe(new TransformNode('scripts', scene), definition, frame);
    try {
      probe.late();
      expect(scene.getMeshByName('objective-marker')!.position.asArray()).toEqual([-200, 212, 200]);
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it('selects a buggy rather than the building on the ground behind it', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const camera = new FreeCamera('camera', new Vector3(0, 1000, -1000), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    MeshBuilder.CreateGround('ground', { width: 2000, height: 2000 }, scene);
    const definition = worldFixture();
    const cell = worldToCell(constructionGrid(definition.grid), { x: 0, y: 0, z: 0 })!;
    const building = makeBuilding(definition, 'building-1', 'item-storage', cell, 0);
    const buggy = {
      id: 'vehicle-1',
      model: 'scrap-buggy',
      position: { x: 0, y: 0.5, z: -0.5 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      steer: 0,
      speed: 0,
      driven: false,
    } as const;
    const frame = new WorldFrame(testScenePorts());
    frame.isCurrent = () => true;
    frame.active = true;
    frame.view = { buildings: [building], vehicles: [buggy] } as unknown as WorldView;
    frame.pointer = { x: engine.getRenderWidth() / 2, y: engine.getRenderHeight() / 2 };
    const probe = new Probe(new TransformNode('scripts', scene), definition, frame);
    try {
      probe.late();
      expect(probe.entity).toBe('building-1');
      const mesh = MeshBuilder.CreateBox('buggy', { size: 40 }, scene);
      mesh.position.set(0, 50, -50);
      mesh.metadata = { worldEntity: buggy.id, vehicle: true };
      mesh.computeWorldMatrix(true);
      probe.late();
      expect(probe.entity).toBe('vehicle-1');
    } finally {
      probe.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
