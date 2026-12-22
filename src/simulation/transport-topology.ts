import { buildingPort } from '@content/machinery-spatial';
import { facingPorts, materialPorts, MATERIAL_PORTS, portDirection } from '@content/transport';
import type { EntityData } from '@contracts/simulation';
import type { ConveyorTurn, MaterialConnection, MaterialPort } from '@contracts/transport';
import type { GridCell } from '@contracts/world';

type MaterialEndpoint = Pick<EntityData, 'id' | 'building'> & {
  transport?: { readonly turn: ConveyorTurn };
};

type MaterialRoute = Pick<MaterialConnection, 'from' | 'output' | 'to' | 'input'>;

export function materialEndpointsAlign(
  source: MaterialEndpoint | undefined,
  output: MaterialPort,
  target: MaterialEndpoint | undefined,
  input: MaterialPort,
): boolean {
  const a = source?.building;
  const b = target?.building;
  return (
    !!a &&
    !!b &&
    materialPorts(a.buildingId, source.transport?.turn).output.includes(output) &&
    (materialPorts(b.buildingId).input.includes(input) ||
      (b.buildingId === 'conveyor' &&
        (a.buildingId !== 'conveyor'
          ? MATERIAL_PORTS.some((side) => side === input)
          : target.transport?.turn === 'straight' && (input === 'left' || input === 'right')))) &&
    facingPorts(a, output, b, input)
  );
}

export const materialRouteKey = ({ from, output, to, input }: MaterialRoute) =>
  JSON.stringify([from, output, to, input]);

/** Cells either side of the world origin that one number can hold together with a direction. */
const CELL_LIMIT = 8192;

const cellNumber = ({ column, row }: GridCell) =>
  (column + CELL_LIMIT) * CELL_LIMIT * 2 + row + CELL_LIMIT;

const directionNumber = ({ column, row }: GridCell) => (row ? 1 - row : 2 - column);

/** The side of a building that faces each direction, by rotation. */
const FACING_SIDES = ([0, 1, 2, 3] as const).map((rotation) => {
  const sides: MaterialPort[] = [];
  for (const port of MATERIAL_PORTS)
    sides[directionNumber(portDirection({ rotation }, port))] = port;
  return sides;
});

/** Index receivers by cell, and machines by facing too, then visit each configured exit once. */
export function automaticMaterialRoutes(entities: readonly MaterialEndpoint[]): MaterialRoute[] {
  const conveyors = new Map<number, MaterialEndpoint>();
  const inputs = new Map<number, { entity: MaterialEndpoint; port: MaterialPort }>();
  const routes: MaterialRoute[] = [];
  const merges: MaterialRoute[] = [];
  for (const entity of entities) {
    const building = entity.building;
    if (!building) continue;
    if (building.buildingId === 'conveyor') {
      conveyors.set(cellNumber(building.cell), entity);
      continue;
    }
    for (const port of materialPorts(building.buildingId).input) {
      const { cell, direction } = buildingPort(building, port)!;
      inputs.set(cellNumber(cell) * 4 + directionNumber(direction), { entity, port });
    }
  }

  const receiver = (cell: GridCell, facing: number) => {
    const conveyor = conveyors.get(cellNumber(cell));
    return conveyor
      ? { entity: conveyor, port: FACING_SIDES[conveyor.building!.rotation][facing] }
      : inputs.get(cellNumber(cell) * 4 + facing);
  };

  for (const source of entities) {
    const building = source.building;
    if (!building) continue;
    for (const output of materialPorts(building.buildingId, source.transport?.turn).output) {
      const { cell, direction } = buildingPort(building, output)!;
      const target = receiver(
        { column: cell.column + direction.column, row: cell.row + direction.row },
        directionNumber({ column: -direction.column, row: -direction.row }),
      );
      if (!target || !materialEndpointsAlign(source, output, target.entity, target.port)) continue;
      const route = { from: source.id, output, to: target.entity.id, input: target.port };
      if (
        building.buildingId === 'conveyor' &&
        target.entity.building!.buildingId === 'conveyor' &&
        target.port !== 'back'
      )
        merges.push(route);
      else routes.push(route);
    }
  }
  const backFeeds = new Set(
    routes.filter((route) => route.input === 'back').map((route) => route.to),
  );
  const frontExits = new Set(
    routes.filter((route) => route.output === 'front').map((route) => route.from),
  );
  return routes.concat(
    merges.filter((merge) => backFeeds.has(merge.to) && frontExits.has(merge.to)),
  );
}
