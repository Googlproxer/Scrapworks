import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Ray } from '@babylonjs/core/Culling/ray';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Scene } from '@babylonjs/core/scene';
import type { BuildingView } from '@contracts/world';
import { MACHINERY_SPATIAL } from '@content/machinery-spatial';
import { machineGeometry } from './machine-geometry';

const kinds = (Object.keys(MACHINERY_SPATIAL) as (keyof typeof MACHINERY_SPATIAL)[]).filter(
  (kind): kind is BuildingView['buildingId'] => kind !== 'test-building' && kind !== 'scrap-buggy',
);
let engine: NullEngine, scene: Scene;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

const build = (kind: BuildingView['buildingId']) => {
  const material = new StandardMaterial('body', scene);
  const parts = machineGeometry(scene, kind, 'machine', material).getChildMeshes();
  for (const part of parts) part.computeWorldMatrix(true);
  return {
    body: parts.filter((part) => part.material === material && part.isEnabled()),
    markers: parts.filter((part) => part.material !== material),
  };
};

// These stand over the inner half of their markers, which stay visible from the side.
const overhanging: readonly string[] = ['deep-extractor', 'depot-storage', 'canning-station'];

it.each(kinds.filter((kind) => !overhanging.includes(kind)))(
  'leaves every port marker of the %s uncovered',
  (kind) => {
    const { body, markers } = build(kind);
    const covered = markers.filter(({ position }) => {
      // Clear above the marker, though a high roof or press may still reach over it.
      const up = new Ray(position.add(new Vector3(0, 2, 0)), Vector3.Up(), 60);
      return body.some((part) => up.intersectsMesh(part).hit);
    });
    expect(covered.map(({ name }) => name)).toEqual([]);
  },
);

it.each(kinds)('keeps the %s on its own cells up to walking height', (kind) => {
  const { rotations, clearance } = MACHINERY_SPATIAL[kind];
  const cells = new Set(
    [...rotations[0], ...clearance].map(({ column, row }) => `${column},${row}`),
  );
  const outside = build(kind).body.flatMap((part) => {
    // The shoreline pipe is fitted to the bank, beyond the footprint.
    if (part.name.includes(':shoreline-')) return [];
    const positions = part.getVerticesData(VertexBuffer.PositionKind)!;
    const matrix = part.getWorldMatrix();
    const names: string[] = [];
    for (let at = 0; at < positions.length; at += 3) {
      const { x, y, z } = Vector3.TransformCoordinates(Vector3.FromArray(positions, at), matrix);
      if (y > 200) continue;
      // Parts may lean over the edge by the width of the cable terminal.
      const near = [-8, 8].some((dx) =>
        [-8, 8].some((dz) =>
          cells.has(`${Math.round((x + dx) / 100)},${Math.round((z + dz) / 100)}`),
        ),
      );
      if (!near) names.push(`${part.name} at ${Math.round(x)}, ${Math.round(y)}, ${Math.round(z)}`);
    }
    return names;
  });
  expect(outside).toEqual([]);
});
