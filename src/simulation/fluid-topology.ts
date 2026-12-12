import { FLUID_PORT_HEIGHT, fluidPorts, WATER_COUPLER_RISE } from '@content/environment';
import { buildingPort, PORT_DIRECTIONS } from '@content/machinery-spatial';
import type { FluidConnection } from '@contracts/environment';
import type { SimulationSnapshot } from '@contracts/simulation';
import type { GridCell, QuarterTurn, BuildingView } from '@contracts/world';
import type { MaterialPort } from '@contracts/transport';
import { cellKey, rotateOffset } from '@core/world-grid';

type FluidLink = Omit<FluidConnection, 'id'>;

export const fluidRouteKey = (edge: FluidLink): string =>
  JSON.stringify([edge.from, edge.output, edge.to, edge.input, edge.bidirectional ?? false]);

export const fluidPairKey = (edge: FluidLink): string =>
  JSON.stringify([edge.from, edge.to].sort());

function faceKey(cell: GridCell, direction: GridCell): string {
  return `${cellKey(cell)}:${cellKey(direction)}`;
}

/** Each shared edge yields at most one link, with reversible ports represented once. */
export function automaticFluidRoutes(buildings: readonly BuildingView[]): FluidLink[] {
  const faces = new Map<
    string,
    {
      id: string;
      pipe: boolean;
      port: MaterialPort;
      input: boolean;
      output: boolean;
      placement: NonNullable<ReturnType<typeof buildingPort>>;
    }
  >();
  for (const building of [...buildings].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const ports = fluidPorts(building.buildingId, building.pipeTurn);
    for (const id of new Set([...ports.input, ...ports.output])) {
      const placement = buildingPort(building, id, FLUID_PORT_HEIGHT);
      if (!placement) continue;
      faces.set(faceKey(placement.cell, placement.direction), {
        id: building.id,
        pipe: building.buildingId === 'pipe',
        port: id,
        input: ports.input.includes(id),
        output: ports.output.includes(id),
        placement,
      });
    }
  }
  const routes: FluidLink[] = [];
  for (const face of faces.values()) {
    const { cell, direction, position } = face.placement;
    const next = faces.get(
      faceKey(
        { column: cell.column + direction.column, row: cell.row + direction.row },
        { column: -direction.column, row: -direction.row },
      ),
    );
    if (!next || face.id === next.id) continue;
    const riseLimit = face.pipe || next.pipe ? 0 : WATER_COUPLER_RISE;
    if (Math.abs(position.y - next.placement.position.y) >= riseLimit + 1e-9) continue;
    if (!face.output || !next.input) continue;
    const bidirectional = face.input && next.output;
    if (bidirectional && face.id > next.id) continue;
    routes.push({
      from: face.id,
      output: face.port,
      to: next.id,
      input: next.port,
      ...(bidirectional ? { bidirectional: true } : {}),
    });
  }
  return routes;
}

/** Use the occupied world faces of old links before rebuilding them as automatic links. */
export function migrateLegacyPipes(save: Pick<SimulationSnapshot, 'entities' | 'resources'>): void {
  const portsById = new Map<string, Set<MaterialPort>>();
  for (const edge of save.resources.environment?.connections ?? []) {
    for (const [id, port] of [
      [edge.from, edge.output],
      [edge.to, edge.input],
    ] as const) {
      const ports = portsById.get(id) ?? new Set();
      ports.add(port);
      portsById.set(id, ports);
    }
  }

  const rotatedFace = (port: MaterialPort, rotation: QuarterTurn) => {
    if (port === 'back-2') return '';
    const { column, row } = PORT_DIRECTIONS[port];
    return rotateOffset(column, row, rotation).join(',');
  };

  for (const entity of save.entities) {
    const pipe = entity.building;
    if (pipe?.buildingId !== 'pipe' || pipe.pipeTurn !== undefined) continue;
    const used = portsById.get(pipe.id) ?? new Set<MaterialPort>();
    if (used.size > 2) {
      entity.building = { ...pipe, buildingId: 'pipe-junction' };
      continue;
    }
    const faces = [...used].map((port) => rotatedFace(port, pipe.rotation));
    for (const offset of [0, 1, 2, 3]) {
      const rotation = ((pipe.rotation + offset) % 4) as QuarterTurn;
      for (const pipeTurn of ['straight', 'left', 'right'] as const) {
        if (pipeTurn !== 'straight' && faces.length < 2) continue;
        const allowed = fluidPorts('pipe', pipeTurn).input.map((port) =>
          rotatedFace(port, rotation),
        );
        if (faces.every((face) => allowed.includes(face))) {
          entity.building = { ...pipe, rotation, pipeTurn };
          break;
        }
      }
      if (entity.building?.pipeTurn !== undefined) break;
    }
  }
}
