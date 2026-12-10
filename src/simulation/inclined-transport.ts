import type { BuildingView, WorldDefinition } from '@contracts/world';
import type { ConveyorTurn, MaterialPort } from '@contracts/transport';
import { buildingPort } from '@content/machinery-spatial';
import { FLUID_PORT_HEIGHT, fluidPorts } from '@content/environment';
import { materialPorts } from '@content/transport';
import { transformOffset } from '@core/world-grid';
import { terrainHeight } from '@core/world-terrain';
import type { ConstructionIndex } from './construction';

const MAX_RISE = Math.tan(Math.PI / 6);

function elevation(
  definition: WorldDefinition,
  building: BuildingView,
  x: number,
  z: number,
): number {
  const point = transformOffset(building.position, { x, y: 0, z }, building.rotation);
  return terrainHeight(definition, point.x, point.z);
}

export function supportsIncline(definition: WorldDefinition, building: BuildingView): boolean {
  const rise = building.rise;
  if (
    !definition.landscape ||
    rise === undefined ||
    !Number.isFinite(rise) ||
    Math.abs(rise) > MAX_RISE ||
    (building.buildingId !== 'conveyor' &&
      (building.buildingId !== 'pipe' || building.pipeTurn !== 'straight'))
  )
    return false;
  for (const x of [-0.5, 0, 0.5])
    for (const z of [-0.5, 0, 0.5]) {
      const gap = building.position.y + rise * z - elevation(definition, building, x, z);
      if (gap < -1e-8 || gap > 0.5 + 1e-8) return false;
    }
  return true;
}

/** Fit each end independently. A connected neighbour's existing port fixes that end. */
export function fitStraightTransport(
  index: ConstructionIndex,
  building: BuildingView,
  conveyorTurn: ConveyorTurn,
  turnOf: (id: string) => ConveyorTurn = () => 'straight',
): BuildingView {
  const pipe = building.buildingId === 'pipe' && building.pipeTurn === 'straight';
  if (
    !index.definition.landscape ||
    (!pipe && (building.buildingId !== 'conveyor' || conveyorTurn !== 'straight'))
  )
    return building;
  const height = pipe ? FLUID_PORT_HEIGHT : 0.55;

  const ports = (side: 'back' | 'front') => {
    const local = buildingPort(building, side, height)!;
    const neighbor = index.buildingAt({
      column: local.cell.column + local.direction.column,
      row: local.cell.row + local.direction.row,
    });
    if (!neighbor) return undefined;
    const spec = pipe
      ? fluidPorts(neighbor.buildingId, neighbor.pipeTurn)
      : materialPorts(neighbor.buildingId, turnOf(neighbor.id));
    const candidates: readonly MaterialPort[] = pipe
      ? [...spec.input, ...spec.output]
      : side === 'back'
        ? spec.output
        : spec.input;
    for (const id of candidates) {
      const port = buildingPort(neighbor, id, height);
      if (
        port?.direction.column === -local.direction.column &&
        port.direction.row === -local.direction.row &&
        port.position.x === local.position.x &&
        port.position.z === local.position.z
      )
        return port.position.y - height;
    }
    return undefined;
  };

  const support = (z: number) =>
    Math.max(...[-0.5, 0, 0.5].map((x) => elevation(index.definition, building, x, z)));

  const back = ports('back'),
    front = ports('front');
  const a = back ?? support(-0.5);
  const b = front ?? support(0.5);
  const rise = b - a;
  const y = (a + b) / 2;
  if (rise === 0 && y === building.position.y) return building;
  return { ...building, position: { ...building.position, y }, rise };
}
