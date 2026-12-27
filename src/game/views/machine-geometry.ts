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
  shorelinePosition,
} from '@content/machinery-spatial';
import { metresToScene, rotateOffset } from '@core/world-grid';
import { landscapeShoreline } from '@simulation/construction';
import { drawMachine, machineParts } from './machine-shapes';
import {
  CONVEYOR_PORT_MARKER_HEIGHT,
  createNorthMarker,
  createPortMarker,
  portMarkerPosition,
  positionPortMarker,
} from './port-marker';

const COLOURS: Readonly<Partial<Record<BuildingView['buildingId'], string>>> = {
  'solar-panel': '#416d91',
  'wind-turbine': '#b3b6a8',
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
  nursery: '#96604f',
  greenhouse: '#72965b',
  'heated-greenhouse': '#8cc7a1',
  glasshouse: '#a9d8e0',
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

  const parts = machineParts(scene, root, id, material);
  const { box, cylinder } = parts;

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
  drawMachine(kind, parts, pipeTurn);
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
    // The pylon draws its own, on its narrower foot.
    if (kind !== 'power-pylon') box('junction-box', 14, y - 42, 14, x + 4, y / 2 - 1, z + 4);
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
