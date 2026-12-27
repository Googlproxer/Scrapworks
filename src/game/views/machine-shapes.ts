import type { Material } from '@babylonjs/core/Materials/material';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { PYLON_SPAN_HEIGHT } from '@content/machinery-spatial';
import type { ConveyorTurn } from '@contracts/transport';
import type { BuildingView } from '@contracts/world';

type Point = readonly [x: number, y: number, z: number];

/** The simple solids every placeholder is assembled from, in scene centimetres. */
export function machineParts(scene: Scene, root: Mesh, id: string, material: Material) {
  const add = (part: Mesh, x: number, y: number, z: number): Mesh => {
    part.parent = root;
    part.position.set(x, y, z);
    part.material = material;
    return part;
  };

  const box = (
    name: string,
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ) => add(MeshBuilder.CreateBox(`${id}:${name}`, { width, height, depth }, scene), x, y, z);

  const cylinder = (
    name: string,
    diameter: number,
    height: number,
    x: number,
    y: number,
    z: number,
    diameterTop = diameter,
  ) =>
    add(
      MeshBuilder.CreateCylinder(
        `${id}:${name}`,
        { diameterBottom: diameter, diameterTop, height, tessellation: 12 },
        scene,
      ),
      x,
      y,
      z,
    );

  /** A box whose top has its own size: a hopper, a chamfered housing or a pitched roof. */
  const taper = (
    name: string,
    [width, depth]: readonly [number, number],
    [topWidth, topDepth]: readonly [number, number],
    height: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const part = box(name, width, height, depth, x, y, z);
    const positions = part.getVerticesData(VertexBuffer.PositionKind)!;
    for (let at = 0; at < positions.length; at += 3) {
      if (positions[at + 1] < 0) continue;
      positions[at] *= topWidth / width;
      positions[at + 2] *= topDepth / depth;
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, part.getIndices(), normals);
    part.setVerticesData(VertexBuffer.PositionKind, positions);
    part.setVerticesData(VertexBuffer.NormalKind, normals);
    return part;
  };

  /** A square bar between two points. */
  const beam = (name: string, thickness: number, from: Point, to: Point) => {
    const start = new Vector3(...from);
    const span = new Vector3(...to).subtract(start);
    const { x, y, z } = start.add(span.scale(0.5));
    const part = box(name, thickness, span.length(), thickness, x, y, z);
    part.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      span.normalize(),
      new Quaternion(),
    );
    return part;
  };

  /** A round pipe through a run of points. */
  const pipe = (name: string, diameter: number, points: readonly Point[]) =>
    add(
      MeshBuilder.CreateTube(
        `${id}:${name}`,
        {
          path: points.map((point) => new Vector3(...point)),
          radius: diameter / 2,
          tessellation: 12,
          cap: Mesh.CAP_ALL,
        },
        scene,
      ),
      0,
      0,
      0,
    );

  /** An open round wall, for basins and chimney mouths. `y` is its middle, as for a cylinder. */
  const ring = (
    name: string,
    outer: number,
    inner: number,
    height: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const edge = [
      [outer, -1],
      [outer, 1],
      [inner, 1],
      [inner, -1],
    ].map(([diameter, side]) => new Vector3(diameter / 2, (side * height) / 2, 0));
    // Corners are doubled so that each face keeps its own flat shade.
    const shape = edge.flatMap((corner, index) => [corner, edge[(index + 1) % edge.length]]);
    return add(
      MeshBuilder.CreateLathe(`${id}:${name}`, { shape, tessellation: 16 }, scene),
      x,
      y,
      z,
    );
  };

  return { box, cylinder, taper, beam, pipe, ring };
}

type MachineParts = ReturnType<typeof machineParts>;

/**
 * Original procedural placeholder silhouettes. Each fills its footprint, shows its working part and
 * leaves the port markers clear: 46 cm in from the edge, 21 cm either side of the port. Two markers
 * on one side need 44 cm either side.
 */
export function drawMachine(
  kind: BuildingView['buildingId'],
  { box, cylinder, taper, beam, pipe, ring }: MachineParts,
  pipeTurn: ConveyorTurn,
): void {
  switch (kind) {
    case 'pipe':
    case 'pipe-junction':
      if (kind === 'pipe' && pipeTurn !== 'straight') {
        const side = pipeTurn === 'left' ? -1 : 1;
        pipe(
          'water-pipe',
          22,
          Array.from({ length: 13 }, (_, segment) => {
            const angle = (segment * Math.PI) / 24;
            return [side * 50 * (1 - Math.cos(angle)), 15, -50 + 50 * Math.sin(angle)] as const;
          }),
        );
      } else cylinder('water-pipe', 22, 100, 0, 15, 0).rotation.x = Math.PI / 2;
      if (kind === 'pipe-junction')
        cylinder('split-pipe', 22, 100, 0, 15, 0).rotation.z = Math.PI / 2;
      break;
    case 'water-pump':
      // A round pump casing at the shore end of a long finned motor.
      for (const z of [22, 78]) box(`foot-${z}`, 76, 22, 16, 50, 33, z);
      cylinder('motor', 66, 84, 50, 78, 34).rotation.x = Math.PI / 2;
      for (const z of [2, 18, 34, 50])
        cylinder(`fin-${z}`, 78, 6, 50, 78, z).rotation.x = Math.PI / 2;
      cylinder('casing', 104, 34, 50, 78, 86).rotation.x = Math.PI / 2;
      cylinder('outlet', 30, 44, 50, 140, 86);
      cylinder('outlet-flange', 44, 8, 50, 160, 86);
      pipe('intake', 30, [
        [50, 78, 100],
        [50, 78, 118],
        [38, 70, 126],
        [12, 48, 126],
        [0, 34, 126],
        [0, 16, 126],
      ]);
      break;
    case 'water-return':
      // A square valve house with a hand wheel, so it never reads as the round pump.
      box('valve-house', 104, 66, 78, 52, 55, 50);
      taper('valve-roof', [116, 90], [64, 44], 26, 52, 101, 50);
      cylinder('wheel-stem', 12, 44, 52, 134, 50);
      ring('hand-wheel', 62, 46, 8, 52, 152, 50);
      for (const [width, depth] of [
        [54, 7],
        [7, 54],
      ])
        box(`spoke-${width}`, width, 6, depth, 52, 152, 50);
      pipe('inlet', 26, [
        [128, 16, 62],
        [128, 74, 62],
        [122, 86, 62],
        [100, 88, 62],
      ]);
      pipe('outfall', 38, [
        [30, 52, 80],
        [22, 50, 104],
        [8, 38, 124],
        [0, 16, 128],
      ]);
      break;
    case 'water-treatment':
      // Tall filter tanks feeding a wide, open settling basin.
      for (const z of [38, 112]) {
        cylinder(`filter-${z}`, 66, 126, 38, 85, z);
        cylinder(`filter-cap-${z}`, 66, 14, 38, 155, z, 34);
        cylinder(`filter-band-${z}`, 72, 8, 38, 120, z);
      }
      cylinder('basin-floor', 176, 34, 208, 39, 100);
      ring('basin', 190, 168, 72, 208, 58, 100);
      cylinder('basin-hub', 26, 60, 208, 72, 100);
      box('skimmer', 160, 8, 14, 208, 100, 100).rotation.y = 0.6;
      pipe('feed', 20, [
        [38, 158, 38],
        [38, 182, 44],
        [38, 188, 60],
        [38, 188, 90],
        [38, 182, 106],
        [38, 158, 112],
      ]);
      pipe('transfer', 20, [
        [38, 188, 75],
        [118, 188, 84],
        [138, 182, 88],
        [146, 164, 90],
        [146, 74, 90],
      ]);
      break;
    case 'water-tank': {
      cylinder('reservoir', 126, 126, 67, 85, 67);
      for (const y of [36, 84, 132]) cylinder(`band-${y}`, 134, 9, 67, y, 67);
      cylinder('dome', 126, 26, 67, 161, 67, 56);
      cylinder('hatch', 42, 12, 67, 179, 67);
      for (const x of [104, 128]) beam(`ladder-${x}`, 6, [x, 22, 134], [x - 12, 158, 118]);
      for (const y of [46, 70, 94, 118, 142])
        box(`rung-${y}`, 26, 5, 5, 116 - ((y - 22) * 12) / 136, y, 134 - ((y - 22) * 16) / 136);
      break;
    }
    case 'canning-station':
      // A tank at the back and a rack of canisters under its filling arm at the front.
      cylinder('tank', 84, 130, 10, 87, 92);
      cylinder('tank-cap', 40, 16, 10, 160, 92);
      box('rack', 164, 14, 62, 50, 58, -2);
      for (const x of [-10, 30, 70, 110]) box(`canister-${x}`, 28, 44, 40, x, 87, -2);
      box('post', 14, 150, 14, 112, 97, 92);
      box('filling-arm', 14, 14, 104, 112, 172, 47);
      cylinder('nozzle', 14, 40, 112, 146, 2);
      break;
    case 'item-storage':
      // One bay of the depot, so the pair read as the same family.
      box('storage-bin', 118, 84, 118, 82, 64, 82);
      box('bay', 74, 34, 132, 82, 119, 82);
      box('ridge', 30, 12, 138, 82, 142, 82);
      for (const x of [26, 138]) box(`post-${x}`, 12, 104, 130, x, 74, 82);
      break;
    case 'depot-storage':
      // Three long bays side by side, so it reads as a warehouse rather than a larger bin.
      box('hall', 262, 96, 262, 100, 68, 100);
      for (const x of [14, 100, 186]) {
        box(`bay-${x}`, 74, 44, 278, x, 132, 100);
        box(`ridge-${x}`, 30, 14, 284, x, 160, 100);
      }
      for (const x of [-34, 57, 143, 234]) box(`post-${x}`, 12, 118, 276, x, 78, 100);
      break;
    case 'battery':
      // A long rack of cells joined by one busbar.
      for (const x of [2, 56, 110, 164, 218]) {
        box(`cell-${x}`, 44, 86, 66, x, 65, 4);
        cylinder(`cell-terminal-${x}`, 14, 14, x, 114, 4);
      }
      box('busbar', 236, 8, 16, 110, 124, 4);
      for (const z of [-32, 40])
        for (const y of [46, 88]) box(`rail-${y}-${z}`, 266, 10, 8, 110, y, z);
      break;
    case 'coal-generator':
      // A boiler drum on its firebox, a chimney at one end and the dynamo at the other.
      box('firebox', 196, 44, 112, 106, 44, 72);
      cylinder('boiler', 116, 196, 106, 96, 72).rotation.z = Math.PI / 2;
      for (const x of [14, 74, 138, 198])
        cylinder(`boiler-band-${x}`, 124, 12, x, 96, 72).rotation.z = Math.PI / 2;
      cylinder('chimney', 46, 150, 44, 212, 72, 38);
      ring('chimney-mouth', 56, 36, 20, 44, 288, 72);
      cylinder('dynamo', 88, 62, 252, 74, 72).rotation.z = Math.PI / 2;
      box('dynamo-bed', 80, 22, 84, 252, 33, 72);
      pipe('steam-pipe', 18, [
        [150, 148, 72],
        [150, 174, 72],
        [162, 184, 72],
        [240, 184, 72],
        [252, 174, 72],
        [252, 110, 72],
      ]);
      taper('coal-bunker', [66, 74], [84, 92], 46, 198, 45, 196);
      taper('coal-heap', [72, 80], [22, 28], 24, 198, 78, 196);
      break;
    case 'nursery':
      // An open potting bench: rows of seedlings under misting pipes, with their tank in a corner.
      box('bench', 192, 44, 192, 100, 44, 100);
      for (const x of [38, 100, 162]) {
        box(`tray-${x}`, 48, 14, 176, x, 73, 100);
        for (const z of [34, 78, 122, 166]) cylinder(`seedling-${x}-${z}`, 30, 34, x, 97, z, 4);
        pipe(`mist-${x}`, 10, [
          [x, 158, -20],
          [x, 158, 224],
        ]);
      }
      for (const x of [-28, 228]) {
        for (const z of [-20, 224]) box(`post-${x}-${z}`, 14, 140, 14, x, 92, z);
        box(`rail-${x}`, 14, 14, 258, x, 164, 102);
      }
      for (const z of [-20, 224]) box(`beam-${z}`, 270, 14, 14, 100, 164, z);
      cylinder('tank', 46, 110, 184, 77, -22);
      cylinder('tank-cap', 46, 10, 184, 137, -22, 20);
      break;
    case 'greenhouse':
      // A steep pitched roof with raised rafters; the heated one is a long arch.
      box('walls', 288, 66, 188, 150, 55, 100);
      box('sill', 300, 12, 200, 150, 90, 100);
      taper('roof', [288, 188], [288, 4], 84, 150, 138, 100);
      for (const x of [6, 78, 150, 222, 294]) {
        taper(`rafter-${x}`, [12, 202], [12, 16], 92, x, 142, 100);
        for (const z of [5, 195]) box(`stud-${x}-${z}`, 12, 74, 10, x, 59, z);
      }
      box('ridge', 306, 10, 18, 150, 186, 100);
      box('vent', 56, 18, 44, 186, 198, 100);
      box('door', 54, 74, 10, 186, 59, 202);
      break;
    case 'heated-greenhouse': {
      // A long arched house over the whole footprint, so it never reads as the first greenhouse.
      box('walls', 300, 90, 200, 150, 65, 100);
      cylinder('arched-roof', 200, 300, 150, 110, 100).rotation.z = Math.PI / 2;
      for (const x of [0, 100, 200, 300])
        cylinder(`rib-${x}`, 218, 12, x, 110, 100).rotation.z = Math.PI / 2;
      cylinder('vent', 45, 45, 150, 225, 100);
      for (const y of [42, 66])
        cylinder(`heating-pipe-${y}`, 14, 300, 150, y, -14).rotation.z = Math.PI / 2;
      break;
    }
    case 'glasshouse':
      // A palm house: a wide glazed hall, a second storey set back on its roof and a tall crown.
      box('hall', 280, 78, 180, 150, 61, 100);
      taper('hall-roof', [292, 192], [212, 112], 40, 150, 120, 100);
      box('upper-storey', 200, 44, 100, 150, 162, 100);
      taper('crown', [212, 112], [84, 10], 56, 150, 212, 100);
      box('ridge', 96, 12, 22, 150, 244, 100);
      for (const x of [8, 79, 150, 221, 292])
        for (const z of [8, 192]) box(`mullion-${x}-${z}`, 12, 82, 12, x, 63, z);
      for (const z of [54, 100, 146])
        for (const x of [8, 292]) box(`end-mullion-${x}-${z}`, 12, 82, 12, x, 63, z);
      for (const x of [54, 118, 182, 246])
        for (const z of [50, 150]) box(`upper-mullion-${x}-${z}`, 10, 46, 10, x, 162, z);
      cylinder('vent', 40, 34, 150, 262, 100, 28);
      break;
    case 'air-scrubber':
      // An intake fan drives air through a duct into a tall, slatted filter tower.
      cylinder('tower-foot', 132, 26, 66, 35, 66, 104);
      cylinder('filter', 80, 110, 66, 100, 66);
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const slat = box(
          `slat-${i}`,
          12,
          104,
          12,
          66 + 42 * Math.sin(angle),
          100,
          66 + 42 * Math.cos(angle),
        );
        slat.rotation.y = angle;
      }
      cylinder('tower-shoulder', 104, 24, 66, 164, 66, 52);
      cylinder('outlet', 40, 54, 66, 200, 66);
      for (const y of [188, 204, 220]) cylinder(`louvre-${y}`, 58, 6, 66, y, 66);
      box('fan-foot', 74, 16, 70, 206, 30, 0);
      ring('fan-housing', 86, 70, 52, 206, 80, 4).rotation.x = Math.PI / 2;
      cylinder('fan-back', 74, 20, 206, 80, 12).rotation.x = Math.PI / 2;
      for (const angle of [0, Math.PI / 2])
        box(`fan-blade-${angle}`, 68, 12, 6, 206, 80, -6).rotation.z = angle + 0.5;
      pipe('duct', 34, [
        [206, 110, 6],
        [206, 146, 8],
        [196, 160, 14],
        [170, 164, 24],
        [104, 164, 52],
        [80, 164, 60],
      ]);
      break;
    case 'conveyor':
      for (let i = -2; i <= 2; i++)
        cylinder(`roller-${i}`, 14, 92, 0, 15, i * 18).rotation.z = Math.PI / 2;
      break;
    case 'sorter':
      box('sorting-housing', 90, 75, 85, 0, 45, 0);
      cylinder('separator', 55, 25, 0, 95, 0);
      box('left-chute', 20, 20, 35, -39, 15, 0);
      box('right-chute', 20, 20, 35, 39, 15, 0);
      box('unmatched-chute', 35, 20, 20, 0, 15, 39);
      break;
    case 'solar-panel':
      // Two tilted rows. The first reaches over the clearance cell on its left.
      for (const [row, left, z] of [
        [0, -70, 2],
        [1, -44, 100],
      ]) {
        const centre = (left + 244) / 2;

        const tilted = (part: Mesh, lift: number) => {
          part.rotation.x = -0.45;
          part.position.y += lift * Math.cos(0.45);
          part.position.z -= lift * Math.sin(0.45);
        };

        tilted(box(`panel-${row}`, 244 - left, 7, 88, centre, 92, z), 0);
        for (const edge of [-1, 1])
          tilted(
            box(
              `frame-${row}-${edge}`,
              248 - left,
              11,
              6,
              centre,
              92 + edge * 44 * Math.sin(0.45),
              z + edge * 44 * Math.cos(0.45),
            ),
            1,
          );
        for (let x = left; x <= 244; x += (244 - left) / 5)
          tilted(box(`divider-${row}-${Math.round(x)}`, 6, 11, 88, x, 92, z), 1);
        for (const x of [10, 100, 190]) {
          box(`post-${row}-${x}`, 12, 62, 12, x, 52, z);
          beam(`strut-${row}-${x}`, 8, [x, 24, z + 34], [x, 84, z + 4]);
        }
      }
      break;
    case 'wind-turbine': {
      // A braced lattice tower with four broad blades.
      for (const x of [-1, 1])
        for (const z of [-1, 1])
          beam(
            `leg-${x}-${z}`,
            11,
            [50 + x * 40, 20, 50 + z * 40],
            [50 + x * 11, 204, 50 + z * 11],
          );
      for (const y of [66, 112, 158]) {
        const width = 91 - (58 * (y - 20)) / 184;
        box(`brace-${y}`, width, 8, width, 50, y, 50);
      }
      box('nacelle', 36, 38, 84, 50, 218, 48);
      cylinder('hub', 34, 22, 50, 218, 100).rotation.x = Math.PI / 2;
      for (const blade of [0, 1, 2, 3]) {
        const angle = Math.PI / 4 + (blade * Math.PI) / 2;
        const part = taper(
          `blade-${blade}`,
          [18, 6],
          [36, 6],
          104,
          50 + 62 * Math.sin(angle),
          218 + 62 * Math.cos(angle),
          100,
        );
        part.rotation.z = -angle;
      }
      break;
    }
    case 'power-pylon': {
      const top = PYLON_SPAN_HEIGHT * 100;
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          const leg = box(`leg-${x}-${z}`, 8, top - 20, 8, x * 19, top / 2 + 5, z * 19);
          // Splayed at the foot and meeting near the crossarm.
          leg.rotation.set((-z * 14) / top, 0, (x * 14) / top);
        }
      for (let height = 90; height < top - 60; height += 120) {
        const width = 50 - (28 * height) / top;
        box(`brace-${height}`, width, 6, width, 0, height, 0);
      }
      box('crossarm', 190, 12, 12, 0, top - 30, 0);
      box('head', 24, 24, 24, 0, top - 24, 0);
      cylinder('insulator', 12, 24, 0, top - 6, 0);
      box('junction-box', 16, 80, 16, -40, 50, -40);
      break;
    }
    case 'recycler':
      // A wide hopper over a crusher with a flywheel on each side.
      box('crusher', 128, 66, 92, 76, 55, 50);
      taper('hopper', [66, 58], [146, 104], 58, 76, 117, 50);
      for (const z of [-4, 104]) box(`hopper-rim-x-${z}`, 158, 18, 10, 76, 151, z);
      for (const x of [2, 150]) box(`hopper-rim-z-${x}`, 10, 18, 118, x, 151, 50);
      for (const x of [6, 146])
        cylinder(`flywheel-${x}`, 74, 14, x, 62, 40).rotation.z = Math.PI / 2;
      box('motor', 48, 52, 46, 178, 48, 22);
      cylinder('motor-shaft', 20, 40, 160, 62, 22).rotation.z = Math.PI / 2;
      box('chute', 52, 12, 52, 100, 46, 92).rotation.x = 0.55;
      break;
    case 'basic-fabricator':
      // A C-frame press over an open bed.
      box('bed', 100, 30, 98, 52, 37, 52);
      box('anvil', 62, 12, 54, 52, 58, 62);
      box('column', 84, 118, 34, 52, 95, 22);
      taper('head', [92, 100], [78, 84], 38, 52, 150, 54);
      cylinder('ram', 30, 36, 52, 116, 64);
      box('press', 58, 14, 50, 52, 94, 64);
      box('control-box', 30, 52, 40, 126, 48, 112);
      break;
    case 'medium-fabricator':
      // Four heavy legs carry a round press turret over the work table.
      box('bed', 156, 28, 120, 100, 36, 76);
      box('table', 84, 14, 74, 100, 57, 76);
      for (const x of [-1, 1])
        for (const z of [-1, 1])
          beam(
            `leg-${x}-${z}`,
            24,
            [100 + x * 82, 22, 76 + z * 58],
            [100 + x * 52, 142, 76 + z * 36],
          );
      taper('shoulder', [148, 112], [112, 88], 34, 100, 152, 76);
      cylinder('turret', 88, 44, 100, 190, 76);
      cylinder('turret-cap', 100, 10, 100, 206, 76);
      cylinder('turret-crown', 46, 16, 100, 219, 76);
      cylinder('ram', 34, 40, 100, 118, 76);
      cylinder('press', 58, 14, 100, 94, 76);
      box('chute', 48, 12, 74, 100, 42, 166).rotation.x = 0.25;
      break;
    case 'advanced-fabricator':
      // A long line with two press heads travelling on one gantry.
      box('bed', 292, 32, 136, 150, 38, 100);
      for (const x of [20, 280]) taper(`tower-${x}`, [44, 168], [36, 128], 152, x, 98, 100);
      for (const z of [58, 142]) box(`gantry-${z}`, 292, 20, 18, 150, 184, z);
      for (const x of [98, 202]) {
        box(`trolley-${x}`, 72, 38, 118, x, 186, 100);
        cylinder(`turret-${x}`, 56, 24, x, 216, 100);
        cylinder(`ram-${x}`, 28, 56, x, 142, 100);
        cylinder(`press-${x}`, 54, 14, x, 110, 100);
        box(`table-${x}`, 66, 16, 72, x, 62, 100);
      }
      box('chute', 48, 12, 60, 100, 44, 178).rotation.x = 0.25;
      break;
    case 'coal-smelter':
      // A squat blast furnace with a tall chimney and an open coal bunker.
      cylinder('furnace', 178, 120, 104, 82, 100, 122);
      for (const [y, diameter] of [
        [48, 180],
        [94, 158],
        [138, 132],
      ])
        cylinder(`band-${y}`, diameter, 12, 104, y, 100);
      cylinder('throat', 122, 34, 104, 159, 100, 56);
      cylinder('chimney', 48, 130, 104, 236, 100, 42);
      ring('chimney-mouth', 62, 40, 22, 104, 302, 100);
      box('hearth', 76, 52, 34, 100, 48, 184);
      taper('hearth-hood', [92, 46], [60, 24], 20, 100, 84, 182);
      taper('coal-bunker', [66, 70], [84, 88], 52, 202, 48, 8);
      taper('coal-heap', [74, 78], [20, 24], 30, 202, 88, 8);
      break;
    case 'smelter':
      // A closed arc furnace fed by three electrodes. No chimney: it burns no coal.
      box('housing', 188, 70, 150, 100, 57, 98);
      taper('lid', [188, 150], [140, 104], 32, 100, 108, 98);
      for (const x of [58, 100, 142]) {
        cylinder(`electrode-${x}`, 22, 92, x, 160, 98);
        cylinder(`clamp-${x}`, 34, 14, x, 176, 98);
      }
      box('yoke', 122, 12, 14, 100, 176, 80);
      for (const x of [44, 156]) box(`mast-${x}`, 16, 168, 16, x, 106, 34);
      box('mast-bar', 128, 14, 16, 100, 188, 34);
      for (const x of [58, 142]) box(`mast-arm-${x}`, 12, 12, 60, x, 176, 58);
      box('spout', 64, 26, 44, 100, 52, 182);
      for (const x of [2, 198])
        for (const z of [50, 146]) box(`buttress-${x}-${z}`, 16, 82, 18, x, 63, z);
      break;
    case 'extractor':
      // Four splayed legs around an exposed auger.
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          box(`foot-${x}-${z}`, 40, 16, 40, 100 + x * 86, 30, 100 + z * 86);
          beam(
            `leg-${x}-${z}`,
            20,
            [100 + x * 86, 24, 100 + z * 86],
            [100 + x * 34, 178, 100 + z * 34],
          );
        }
      cylinder('drill', 28, 160, 100, 102, 100);
      for (const y of [52, 78, 104, 130, 156])
        cylinder(`auger-${y}`, 66, 7, 100, y, 100).rotation.z = 0.24;
      ring('collar', 116, 84, 22, 100, 33, 100);
      box('crown', 112, 26, 112, 100, 186, 100);
      cylinder('motor', 78, 46, 100, 220, 100);
      cylinder('motor-cap', 44, 14, 100, 249, 100);
      box('chute', 48, 12, 70, 100, 44, 172).rotation.x = 0.3;
      break;
    case 'deep-extractor':
      // An open derrick, twice the height of the first extractor's gantry.
      for (const x of [-1, 1])
        for (const z of [-1, 1]) box(`leg-${x}-${z}`, 16, 290, 16, 100 + x * 82, 160, 100 + z * 82);
      for (const y of [120, 215])
        for (const side of [-1, 1]) {
          box(`rail-x-${y}-${side}`, 164, 10, 10, 100, y, 100 + side * 82);
          box(`rail-z-${y}-${side}`, 10, 10, 164, 100 + side * 82, y, 100);
        }
      cylinder('drill', 58, 230, 100, 130, 100);
      cylinder('collar', 104, 40, 100, 42, 100);
      box('crown', 190, 24, 190, 100, 300, 100);
      box('motor', 92, 60, 92, 100, 342, 100);
      // One chute for each output belt.
      for (const side of [-1, 1]) box(`chute-${side}`, 56, 34, 70, 100, 39, 100 + side * 106);
      break;
    case 'laboratory':
      // Samples in an open-sided cabinet, a reading console and one tall specimen tube.
      box('bench', 192, 58, 130, 100, 51, 76);
      for (const x of [14, 110])
        for (const z of [20, 132]) box(`frame-${x}-${z}`, 10, 66, 10, x, 113, z);
      box('cabinet-back', 96, 66, 8, 62, 113, 20);
      box('cabinet-roof', 116, 12, 130, 62, 150, 76);
      for (const x of [36, 62, 88]) {
        cylinder(`sample-${x}`, 20, 42, x, 101, 84);
        cylinder(`stopper-${x}`, 12, 10, x, 127, 84);
      }
      box('console-foot', 56, 22, 34, 158, 91, 106);
      box('console', 66, 46, 12, 158, 118, 112).rotation.x = -0.4;
      cylinder('specimen-base', 58, 14, 160, 87, 48);
      cylinder('specimen', 40, 104, 160, 142, 48);
      cylinder('specimen-cap', 56, 18, 160, 200, 48);
      box('intake', 56, 34, 44, 100, 39, 170);
      break;
    default:
      break;
  }
}
