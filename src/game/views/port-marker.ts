import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { GridCell, WorldPosition } from '@contracts/world';
import { metresToScene } from '@core/world-grid';
import { conveyorExit, portDirection } from '@content/transport';
import type { ConveyorTurn } from '@contracts/transport';
import { Matrix } from '@babylonjs/core/Maths/math.vector';

const slopes = new WeakMap<AbstractMesh, number>();

export function inclineSegment(mesh: AbstractMesh, rise = 0): void {
  if ((slopes.get(mesh) ?? 0) === rise) return;
  const matrix = Matrix.Identity();
  matrix.setRowFromFloats(2, 0, rise, 1, 0);
  mesh.setPreTransformMatrix(matrix);
  slopes.set(mesh, rise);
}

type PortFlow = 'input' | 'output' | 'both';

interface PortEndpoint {
  position: WorldPosition;
  direction: GridCell;
}

/** One unlit material shared by every port marker. */
export const PORT_MARKER_MATERIAL = 'logistics-port-markers';

const plate = Color3.FromHexString('#17252d');
const materialIn = Color3.FromHexString('#6de7d2');
const materialOut = Color3.FromHexString('#ffbf68');
const waterPort = Color3.FromHexString('#85baff');

export const CONVEYOR_PORT_MARKER_HEIGHT = 0.28;

export function positionConveyorExit(marker: AbstractMesh, turn: ConveyorTurn): void {
  const direction = portDirection({ rotation: 0 }, conveyorExit(turn));
  positionPortMarker(
    marker,
    {
      position: { x: direction.column / 2, y: CONVEYOR_PORT_MARKER_HEIGHT, z: direction.row / 2 },
      direction,
    },
    'output',
  );
}

/** Inset a marker onto its own side of the shared edge. The actual port stays on the edge. */
export function portMarkerPosition(
  { position, direction }: PortEndpoint,
  lateral = 0,
): { x: number; y: number; z: number } {
  const { x, y, z } = metresToScene(position);
  const { column, row } = direction;
  return { x: x - column * 24 + row * lateral, y, z: z - row * 24 - column * lateral };
}

export function positionPortMarker(
  marker: AbstractMesh,
  endpoint: PortEndpoint,
  flow: PortFlow,
  lateral = 0,
): void {
  const { x, y, z } = portMarkerPosition(endpoint, lateral);
  const { column, row } = endpoint.direction;
  marker.position.set(x, y, z);
  marker.rotation.y = Math.atan2(column, row) + (flow === 'input' ? Math.PI : 0);
}

function markerGeometry(
  name: string,
  root: Mesh,
  draw: (
    face: (points: readonly (readonly [number, number])[], y: number, color: Color3) => void,
  ) => void,
): Mesh {
  const scene = root.getScene();
  const marker = new Mesh(name, scene);
  marker.parent = root;

  let material = scene.getMaterialByName(PORT_MARKER_MATERIAL);
  if (!material) {
    const unlit = new StandardMaterial(PORT_MARKER_MATERIAL, scene);
    unlit.disableLighting = true;
    unlit.emissiveColor = Color3.White();
    unlit.specularColor = Color3.Black();
    unlit.backFaceCulling = false;
    material = unlit;
  }
  marker.material = material;

  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];

  const face = (points: readonly (readonly [number, number])[], y: number, color: Color3) => {
    const start = positions.length / 3;
    for (const [x, z] of points) {
      positions.push(x, y, z);
      colors.push(color.r, color.g, color.b, 1);
    }
    for (let i = 1; i < points.length - 1; i++) indices.push(start, start + i, start + i + 1);
  };

  draw(face);
  const data = new VertexData();
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;
  data.applyToMesh(marker);
  return marker;
}

export function createNorthMarker(root: Mesh, name: string): Mesh {
  return markerGeometry(name, root, (face) => {
    face(
      [
        [-12, -11],
        [-12, 11],
        [12, 11],
        [12, -11],
      ],
      0,
      plate,
    );
    const ink = Color3.White();
    face(
      [
        [-7, -7],
        [-7, 7],
        [-4, 7],
        [-4, -7],
      ],
      1,
      ink,
    );
    face(
      [
        [4, -7],
        [4, 7],
        [7, 7],
        [7, -7],
      ],
      1,
      ink,
    );
    face(
      [
        [-6, 7],
        [-3, 7],
        [7, -7],
        [4, -7],
      ],
      1,
      ink,
    );
  });
}

/** A filled direction arrow on a dark plate, readable on both the body and the placement ghost. */
export function createPortMarker(
  name: string,
  root: Mesh,
  endpoint: PortEndpoint,
  flow: PortFlow,
  network: 'material' | 'water' | 'overflow',
  lateral = 0,
): Mesh {
  const glyph = network === 'water' ? waterPort : flow === 'input' ? materialIn : materialOut;
  const tail = flow === 'both' ? -4 : -16;
  const marker = markerGeometry(name, root, (face) => {
    face(
      [
        [-21, -22],
        [-21, 22],
        [21, 22],
        [21, -22],
      ],
      0,
      plate,
    );
    face(
      [
        [-5, tail],
        [-5, 5],
        [5, 5],
        [5, tail],
      ],
      1,
      glyph,
    );
    face(
      [
        [-15, 4],
        [0, 18],
        [15, 4],
      ],
      1,
      glyph,
    );
    if (flow === 'both')
      face(
        [
          [-15, -4],
          [15, -4],
          [0, -18],
        ],
        1,
        glyph,
      );
  });
  positionPortMarker(marker, endpoint, flow, lateral);
  return marker;
}
