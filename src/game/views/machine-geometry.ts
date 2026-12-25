import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { Material } from '@babylonjs/core/Materials/material';
import type { BuildingView, QuarterTurn, WorldDefinition } from '@contracts/world';
import type { ConveyorTurn } from '@contracts/transport';
import { materialPorts } from '@content/transport';
import { isPipe, fluidPorts, junctionPort } from '@content/environment';
import type { CardinalDirection } from '@contracts/environment';
import type { MaterialPort } from '@contracts/transport';
import {
  buildingPort,
  hasPowerTerminal,
  MACHINERY_SPATIAL,
  powerTerminalPosition,
  PYLON_SPAN_HEIGHT,
  shorelinePosition,
} from '@content/machinery-spatial';
import { metresToScene, rotateOffset } from '@core/world-grid';
import { landscapeShoreline } from '@simulation/construction';
import {
  CONVEYOR_PORT_MARKER_HEIGHT,
  createNorthMarker,
  createPortMarker,
  portMarkerPosition,
  positionPortMarker,
} from './port-marker';

const COLOURS: Readonly<Partial<Record<BuildingView['buildingId'], string>>> = {
  'solar-panel': '#416d91',
  'wind-turbine': '#d6d9c8',
  'power-pylon': '#8c9a9b',
  recycler: '#b9854e',
  'basic-fabricator': '#628a75',
  'medium-fabricator': '#477d91',
  'advanced-fabricator': '#5b6f96',
  'coal-smelter': '#5e4a3f',
  smelter: '#7d5a48',
  extractor: '#ac9a54',
  'deep-extractor': '#66788a',
  laboratory: '#6b9290',
  'water-pump': '#648b9c',
  pipe: '#729fa9',
  'pipe-junction': '#729fa9',
  'water-treatment': '#77a9b4',
  'water-tank': '#688c9d',
  'item-storage': '#9b7048',
  'depot-storage': '#b07a3c',
  'water-return': '#77a9b4',
  'canning-station': '#5f8f9f',
  greenhouse: '#72965b',
  'heated-greenhouse': '#8cc7a1',
  battery: '#a59554',
  'coal-generator': '#53534c',
  'air-scrubber': '#8fa98a',
};

export const buildingColour = (kind?: BuildingView['buildingId']): string =>
  (kind && COLOURS[kind]) ?? '#384a4d';

const shoreAttachments = new WeakMap<AbstractMesh, { arm: Mesh; tip: Mesh; mount: Vector3 }>();
const junctionMarkers = new WeakMap<
  AbstractMesh,
  { north: Mesh; arrow: Mesh; ports: ReadonlyMap<MaterialPort, Mesh>; layout: BuildingView }
>();

export function syncJunctionDirections(
  root: AbstractMesh,
  rotation: QuarterTurn,
  overflow?: CardinalDirection,
): void {
  const parts = junctionMarkers.get(root);
  if (!parts) return;
  const { north, arrow, ports, layout } = parts;
  const facing = { rotation };
  const northPort = buildingPort(layout, junctionPort(facing, 'north'))!;
  north.position.set(47 * northPort.direction.column, 31, 47 * northPort.direction.row);
  north.rotation.y = -(rotation * Math.PI) / 2;
  const active = overflow && junctionPort(facing, overflow);
  for (const [port, marker] of ports) marker.setEnabled(port !== active);
  arrow.setEnabled(!!active);
  if (active) positionPortMarker(arrow, buildingPort(layout, active, 0.28)!, 'output');
}

export function fitShorelineAttachment(
  root: AbstractMesh,
  world: WorldDefinition,
  building: BuildingView,
): void {
  const parts = shoreAttachments.get(root);
  if (!parts) return;
  const { arm, tip, mount } = parts;
  const intake = landscapeShoreline(world, building)?.intake;
  if (!intake) {
    arm.position.copyFromFloats(mount.x, mount.y, mount.z + 22.5);
    arm.rotationQuaternion = null;
    arm.rotation.x = Math.PI / 2;
    arm.scaling.y = 1;
    tip.setEnabled(false);
    return;
  }
  const inverse = ((4 - building.rotation) % 4) as QuarterTurn;
  const [x, z] = rotateOffset(
    intake.x - building.position.x,
    intake.z - building.position.z,
    inverse,
  );
  const end = new Vector3(x * 100, (intake.y - building.position.y) * 100, z * 100);
  const elbow = new Vector3(end.x, Math.max(mount.y, end.y + 12), end.z);
  const direction = elbow.subtract(mount);
  arm.position.copyFrom(Vector3.Center(mount, elbow));
  arm.scaling.y = direction.length() / 45;
  arm.rotationQuaternion ??= new Quaternion();
  Quaternion.FromUnitVectorsToRef(Vector3.Up(), direction.normalize(), arm.rotationQuaternion);
  tip.position.copyFrom(Vector3.Center(elbow, end));
  tip.scaling.y = elbow.y - end.y;
  tip.setEnabled(true);
}

/** Water and material markers on the same side move apart by this much, in scene centimetres. */
const SHARED_SIDE_OFFSET = 23;

function portMarkerHeight(kind: BuildingView['buildingId']): number {
  if (kind === 'sorter') return 1.12;
  if (kind === 'conveyor') return CONVEYOR_PORT_MARKER_HEIGHT;
  return isPipe(kind) ? 0.28 : 0.23;
}

/** Scene position of the first material port marker a placed building shows in one direction. */
export function materialMarkerPoint(
  building: BuildingView,
  direction: 'input' | 'output',
): Vector3 | undefined {
  const { buildingId: kind, pipeTurn } = building;
  const port = materialPorts(kind)[direction].at(0);
  const endpoint = port && buildingPort(building, port, portMarkerHeight(kind));
  if (!endpoint) return;
  const fluids = fluidPorts(kind, pipeTurn);
  const shared = [...fluids.input, ...fluids.output].some((side) => side === port);
  const { x, y, z } = portMarkerPosition(endpoint, shared ? -SHARED_SIDE_OFFSET : 0);
  return new Vector3(x, y, z);
}

/** Original editable procedural prototype silhouettes; centimetres, presentation only. */
export function machineGeometry(
  scene: Scene,
  kind: BuildingView['buildingId'],
  id: string,
  material: Material,
  selectable = true,
  pipeTurn: ConveyorTurn = 'straight',
): Mesh {
  const root = new Mesh(`entity:${id}`, scene);
  const spatial = MACHINERY_SPATIAL[kind];
  root.material = material;

  const box = (
    name: string,
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const part = MeshBuilder.CreateBox(`${id}:${name}`, { width, height, depth }, scene);
    part.parent = root;
    part.position.set(x, y, z);
    part.material = material;
    return part;
  };

  const cylinder = (
    name: string,
    diameter: number,
    height: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const part = MeshBuilder.CreateCylinder(
      `${id}:${name}`,
      { diameter, height, tessellation: 12 },
      scene,
    );
    part.parent = root;
    part.position.set(x, y, z);
    part.material = material;
    return part;
  };

  for (const [index, part] of spatial.solids.entries()) {
    const height = kind === 'test-building' ? 120 : 22;
    box(
      `base-${index}`,
      part.width * 100 - 6,
      height,
      part.depth * 100 - 6,
      (part.column + (part.width - 1) / 2) * 100,
      height / 2,
      (part.row + (part.depth - 1) / 2) * 100,
    );
  }
  if (kind === 'conveyor' || isPipe(kind)) box('base', 92, 8, 96, 0, 4, 0);
  switch (kind) {
    case 'pipe':
    case 'pipe-junction':
      if (kind === 'pipe' && pipeTurn !== 'straight') {
        const side = pipeTurn === 'left' ? -1 : 1;
        const path = Array.from({ length: 13 }, (_, segment) => {
          const angle = (segment * Math.PI) / 24;
          return new Vector3(side * 50 * (1 - Math.cos(angle)), 15, -50 + 50 * Math.sin(angle));
        });
        const elbow = MeshBuilder.CreateTube(
          `${id}:water-pipe`,
          {
            path,
            radius: 11,
            tessellation: 12,
            cap: Mesh.CAP_ALL,
          },
          scene,
        );
        elbow.parent = root;
        elbow.material = material;
      } else cylinder('water-pipe', 22, 100, 0, 15, 0).rotation.x = Math.PI / 2;
      if (kind === 'pipe-junction')
        cylinder('split-pipe', 22, 100, 0, 15, 0).rotation.z = Math.PI / 2;
      break;
    case 'water-pump':
      cylinder('pump-motor', 55, 70, 50, 50, 55);
      break;
    case 'water-return':
      break;
    case 'water-treatment':
      cylinder('filter-left', 35, 100, -25, 60, 0);
      cylinder('filter-right', 35, 100, 25, 60, 0);
      break;
    case 'water-tank':
      cylinder('reservoir', 95, 120, 52, 70, 52);
      break;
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
      box('storage-bin', 162, 87, 156, 50, 63, 50);
      box('lid', 173, 12, 165, 50, 112, 50);
      for (const x of [-24, 124]) box(`reinforcement-${x}`, 12, 97, 162, x, 64, 50);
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
      box('battery-bank', 95, 90, 70, 0, 60, 0);
      box('positive-terminal', 20, 15, 20, 25, 115, 0);
      break;
    case 'coal-generator':
      box('boiler', 100, 90, 100, 0, 60, 0);
      cylinder('chimney', 30, 120, 30, 130, 0);
      break;
    case 'greenhouse':
      box('greenhouse-frame', 100, 95, 110, 0, 60, 0);
      box('roof-ridge', 20, 25, 115, 0, 120, 0);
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
    case 'air-scrubber':
      cylinder('air-filter', 80, 120, 0, 70, 0);
      box('fan-housing', 90, 20, 90, 0, 140, 0);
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
    case 'solar-panel': {
      box('support', 15, 80, 15, 0, 50, 0);
      const panel = box('solar-array', 140, 8, 100, 0, 90, 0);
      panel.rotation.x = -0.35;
      for (let i = -1; i <= 1; i++)
        box(`cell-divider-${i}`, 2, 3, 96, i * 35, 97, 0).rotation.x = -0.35;
      break;
    }
    case 'wind-turbine': {
      cylinder('mast', 20, 160, 0, 90, 0);
      const rotor = box('rotor', 14, 120, 8, 0, 165, 12);
      rotor.rotation.z = 0.5;
      const blade = box('cross-blade', 120, 14, 8, 0, 165, 12);
      blade.rotation.z = 0.5;
      cylinder('hub', 25, 22, 0, 165, 12).rotation.x = Math.PI / 2;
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
      cylinder('hopper', 85, 70, 75, 55, 55);
      box('feed-mouth', 65, 16, 45, 75, 100, 55);
      break;
    case 'basic-fabricator':
      box('press-frame', 90, 90, 85, 50, 60, 60);
      box('press', 65, 20, 60, 50, 105, 60);
      break;
    case 'medium-fabricator':
      box('housing', 100, 85, 90, 0, 60, 0);
      box('assembly-arm', 20, 70, 20, 35, 110, 0);
      box('cross-arm', 85, 15, 20, 0, 145, 0);
      break;
    case 'advanced-fabricator':
      box('housing', 150, 85, 110, 0, 60, 0);
      box('gantry', 150, 15, 20, 0, 140, 0);
      box('assembly-arm', 20, 60, 20, -40, 110, 0);
      box('second-arm', 20, 60, 20, 40, 110, 0);
      break;
    case 'coal-smelter':
      box('furnace', 110, 95, 110, 0, 55, 0);
      cylinder('stack', 34, 150, 30, 165, 30);
      box('coal-hopper', 50, 40, 40, -30, 115, -30);
      break;
    case 'smelter':
      box('furnace', 110, 95, 110, 0, 55, 0);
      cylinder('stack', 28, 120, 30, 150, 30);
      box('hearth', 60, 24, 20, 0, 40, -56);
      break;
    case 'extractor':
      cylinder('drill', 35, 110, 0, 70, 0);
      box('gantry', 105, 20, 100, 0, 130, 0);
      box('motor', 65, 50, 65, 0, 160, 0);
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
      box('desk', 105, 65, 85, 0, 45, 0);
      cylinder('sample-left', 22, 45, -25, 100, 0);
      cylinder('sample-right', 22, 60, 25, 105, 0);
      box('readout', 45, 35, 12, 0, 85, -35);
      break;
  }
  const layout: BuildingView = {
    id,
    buildingId: kind,
    cell: { column: 0, row: 0 },
    position: { x: 0, y: 0, z: 0 },
    rotation: 0,
    footprint: spatial.footprint,
  };
  if (hasPowerTerminal(kind)) {
    const { x, y, z } = metresToScene(powerTerminalPosition(layout));
    cylinder('power-terminal', 12, 25, x, y - 12.5, z);
  }
  const shoreline = shorelinePosition(layout);
  if (shoreline) {
    const { x, z } = metresToScene(shoreline);
    const arm = cylinder('shoreline-attachment', 25, 45, x, 18, z - 20);
    const tip = cylinder('shoreline-tip', 25, 1, x, 18, z);
    arm.rotation.x = Math.PI / 2;
    tip.setEnabled(false);
    shoreAttachments.set(root, { arm, tip, mount: new Vector3(x, 18, z - 42.5) });
  }
  const ports = materialPorts(kind);
  const fluids = fluidPorts(kind, pipeTurn);
  const waterSides = new Set([...fluids.input, ...fluids.output]);
  const materialSides = new Set([...ports.input, ...ports.output]);
  const markerHeight = portMarkerHeight(kind);
  for (const direction of ['input', 'output'] as const)
    for (const port of ports[direction])
      createPortMarker(
        `${id}:${direction}-port-${port}`,
        root,
        buildingPort(layout, port, markerHeight)!,
        direction,
        'material',
        waterSides.has(port) ? -SHARED_SIDE_OFFSET : 0,
      );
  const waterMarkers = new Map<MaterialPort, Mesh>();
  for (const port of waterSides) {
    const flow = fluids.input.includes(port)
      ? fluids.output.includes(port)
        ? 'both'
        : 'input'
      : 'output';
    const marker = createPortMarker(
      `${id}:water-${flow}-${port}`,
      root,
      buildingPort(layout, port, markerHeight)!,
      flow,
      'water',
      materialSides.has(port) ? SHARED_SIDE_OFFSET : 0,
    );
    if (kind === 'pipe-junction') waterMarkers.set(port, marker);
  }
  if (kind === 'pipe-junction') {
    junctionMarkers.set(root, {
      layout,
      north: createNorthMarker(root, `${id}:north-marker`),
      arrow: createPortMarker(
        `${id}:overflow-arrow`,
        root,
        buildingPort(layout, 'front', markerHeight)!,
        'output',
        'overflow',
      ),
      ports: waterMarkers,
    });
    syncJunctionDirections(root, 0);
  }
  for (const part of [root, ...root.getChildMeshes()]) {
    if (selectable) part.metadata = { worldEntity: id };
    part.isPickable = selectable;
  }
  return root;
}
