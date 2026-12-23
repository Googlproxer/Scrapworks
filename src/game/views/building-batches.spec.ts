import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Ray } from '@babylonjs/core/Culling/ray';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Scene } from '@babylonjs/core/scene';
import type { BuildingView } from '@contracts/world';
import { makeBuilding } from '@simulation/construction';
import { worldFixture } from '../../../tests/support/world-fixture';
import { BuildingBatches } from './building-batches';
import { machineGeometry } from './machine-geometry';
import { inclineSegment } from './port-marker';

const definition = worldFixture();
let engine: NullEngine, scene: Scene, batches: BuildingBatches;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  batches = new BuildingBatches(scene);
});
afterEach(() => {
  batches.dispose();
  scene.dispose();
  engine.dispose();
});

const building = (
  id: string,
  kind: BuildingView['buildingId'],
  column: number,
  row = 4,
  rotation: BuildingView['rotation'] = 0,
): BuildingView => makeBuilding(definition, id, kind, { column, row }, rotation);

const bodies = () =>
  scene.meshes.filter(
    (mesh): mesh is Mesh => !!(mesh.metadata as { buildingBatch?: true } | null)?.buildingBatch,
  );

/** Every drawn instance's position, rounded so the order of slots does not matter. */
const drawn = () =>
  bodies()
    .flatMap((mesh) =>
      Array.from({ length: mesh.thinInstanceCount }, (_, index) =>
        [12, 13, 14]
          .map((at) => Math.round(mesh._thinInstanceDataStorage.matrixData![index * 16 + at]))
          .join(),
      ),
    )
    .sort();

const at = ({ position: { x, y, z } }: BuildingView) =>
  [x, y, z].map((metres) => Math.round(metres * 100)).join();

const down = ({ position }: BuildingView) =>
  new Ray(new Vector3(position.x * 100, 1000, position.z * 100), Vector3.Down(), 2000);

const markersOf = (id: string) => scene.getMeshByName(`entity:${id}:ports`) as Mesh;

it('draws one mesh per building kind and keeps the rest when one is removed', () => {
  const belts = Array.from({ length: 9 }, (_, index) =>
    building(`belt-${index}`, 'conveyor', index),
  );
  const smelter = building('smelter', 'smelter', 4, 8);
  for (const item of [...belts, smelter]) batches.set(item);
  batches.flush();
  expect(bodies()).toHaveLength(2);
  expect(drawn()).toEqual([...belts, smelter].map(at).sort());

  batches.remove('belt-2');
  batches.remove('smelter');
  batches.flush();
  expect(bodies()).toHaveLength(1);
  expect(drawn()).toEqual(
    belts
      .filter(({ id }) => id !== 'belt-2')
      .map(at)
      .sort(),
  );
  // The building moved into the freed slot is still the one it was.
  expect(batches.pick(down(belts[8]))?.id).toBe('belt-8');
  expect(batches.pick(down(belts[2]))).toBeNull();

  batches.retain(new Set(['belt-0']));
  batches.flush();
  expect(drawn()).toEqual([at(belts[0])]);
});

it('splits a kind by map square so distant buildings can be culled', () => {
  const near = building('near', 'conveyor', 4);
  batches.set(near);
  batches.set({ ...near, id: 'far', position: { ...near.position, x: near.position.x + 640 } });
  batches.flush();
  expect(bodies()).toHaveLength(2);
  const centres = bodies().map((mesh) => mesh.getBoundingInfo().boundingBox.centerWorld.x);
  expect(Math.abs(centres[0] - centres[1])).toBeCloseTo(64000);
});

it('places a turned and sloping belt exactly where its own mesh would stand', () => {
  const slope: BuildingView = { ...building('slope', 'conveyor', 5, 6, 1), rise: 0.5 };
  batches.set(slope);
  batches.flush();
  const root = machineGeometry(scene, 'conveyor', 'own', new StandardMaterial('own', scene));
  root.position.set(slope.position.x * 100, slope.position.y * 100, slope.position.z * 100);
  root.rotation.y = Math.PI / 2;
  inclineSegment(root, 0.5);
  const expected = root.computeWorldMatrix(true).asArray();
  const actual = Matrix.FromArray(bodies()[0]._thinInstanceDataStorage.matrixData!).asArray();
  for (const [index, value] of expected.entries()) expect(actual[index]).toBeCloseTo(value, 3);
});

it('picks the building a ray really touches, not the empty part of its footprint', () => {
  const lab = building('lab', 'laboratory', 4, 4);
  const belt = building('belt', 'conveyor', 9, 4);
  for (const item of [lab, belt]) batches.set(item);
  batches.flush();
  const hit = batches.pick(down(lab))!;
  expect(hit.id).toBe('lab');
  expect(hit.buildingId).toBe('laboratory');
  expect(hit.distance).toBeGreaterThan(800);
  expect(hit.distance).toBeLessThan(1000);
  const short = down(lab);
  short.length = 100;
  expect(batches.pick(short)).toBeNull();
  const beside = down(belt);
  beside.origin.x += 60;
  expect(batches.pick(beside)).toBeNull();
});

it('lifts one building out of its batch while anything still holds it', () => {
  const belts = [4, 5].map((column) => building(`belt-${column}`, 'conveyor', column));
  for (const belt of belts) batches.set(belt);
  batches.flush();
  const [first, second] = [batches.lift('belt-4')!, batches.lift('belt-4')!];
  expect(drawn()).toEqual([at(belts[1])]);
  expect(second.meshes).toBe(first.meshes);
  expect(first.meshes[0].metadata).toEqual({ worldEntity: 'belt-4' });
  expect(first.meshes[0].material).toBe(bodies()[0].material);
  expect(batches.pick(down(belts[0]))?.id).toBe('belt-4');

  first.release();
  first.release();
  expect(first.meshes[0].isDisposed()).toBe(false);
  second.release();
  expect(first.meshes.every((mesh) => mesh.isDisposed())).toBe(true);
  expect(drawn()).toEqual(belts.map(at).sort());

  // A change or removal ends the lift, and a late release does nothing.
  const stale = batches.lift('belt-4')!;
  batches.turnBelt('belt-4', 'left');
  expect(stale.meshes[0].isDisposed()).toBe(true);
  stale.release();
  batches.flush();
  expect(drawn()).toEqual(belts.map(at).sort());
  const removed = batches.lift('belt-5')!;
  batches.remove('belt-5');
  removed.release();
  batches.flush();
  expect(drawn()).toEqual([at(belts[0])]);
});

it('turns the exit marker of only the belt that bends', () => {
  for (const column of [4, 5]) batches.set(building(`belt-${column}`, 'conveyor', column));
  batches.turnBelt('belt-5', 'left');
  batches.flush();
  expect(bodies()).toHaveLength(2);

  const exit = (id: string) => {
    batches.lift(id);
    const { minimum } = markersOf(id).getBoundingInfo();
    return minimum.x;
  };

  // A straight belt's markers stay in the middle; a left exit reaches the belt's left edge.
  expect(exit('belt-4')).toBeCloseTo(-21);
  expect(exit('belt-5')).toBeCloseTo(-48);
});

it('gives a junction its own overflow arrow and keeps its north mark facing north', () => {
  batches.set(building('a', 'pipe-junction', 4));
  batches.set(building('b', 'pipe-junction', 6, 4, 1));
  batches.flush();

  const count = () => bodies().length;

  expect(count()).toBe(2);
  batches.setOverflow('a', 'south');
  batches.flush();
  expect(count()).toBe(2);
  batches.set(building('c', 'pipe-junction', 8));
  batches.flush();
  expect(count()).toBe(3);
  for (const id of ['b', 'c']) {
    batches.lift(id);
    const markers = markersOf(id);
    markers.computeWorldMatrix(true);
    const { maximumWorld } = markers.getBoundingInfo().boundingBox;
    expect(maximumWorld.z - markers.position.z).toBeCloseTo(58);
  }
});

it('reports bounds and releases every mesh and material', () => {
  const smelter = building('smelter', 'smelter', 4);
  batches.set(smelter);
  batches.flush();
  const { minimumWorld, maximumWorld } = batches.bounds('smelter')!.boundingBox;
  expect(maximumWorld.y).toBeCloseTo(smelter.position.y * 100 + 210);
  expect(minimumWorld.y).toBeCloseTo(smelter.position.y * 100);
  expect(batches.bounds('missing')).toBeUndefined();
  batches.lift('smelter');
  batches.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials.some(({ name }) => name.startsWith('building:'))).toBe(false);
});
