import { buildingPort } from '@content/machinery-spatial';
import { facingPorts, materialPorts, MATERIAL_PORTS } from '@content/transport';
import type { EntityData } from '@contracts/simulation';
import type { ConveyorTurn, MaterialConnection, MaterialPort } from '@contracts/transport';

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

/** Index receiving sides by the occupied cell and facing, then visit each configured exit once. */
export function automaticMaterialRoutes(entities: readonly MaterialEndpoint[]): MaterialRoute[] {
  const inputs = new Map<string, { entity: MaterialEndpoint; port: MaterialPort }>();
  const routes: MaterialRoute[] = [];
  const merges: MaterialRoute[] = [];
  for (const entity of entities) {
    const building = entity.building;
    if (!building) continue;
    const sides =
      building.buildingId === 'conveyor'
        ? MATERIAL_PORTS
        : materialPorts(building.buildingId).input;
    for (const port of sides) {
      const { cell, direction } = buildingPort(building, port)!;
      inputs.set(`${cell.column},${cell.row},${direction.column},${direction.row}`, {
        entity,
        port,
      });
    }
  }
  for (const source of entities) {
    const building = source.building;
    if (!building) continue;
    for (const output of materialPorts(building.buildingId, source.transport?.turn).output) {
      const { cell, direction } = buildingPort(building, output)!;
      const target = inputs.get(
        `${cell.column + direction.column},${cell.row + direction.row},${-direction.column},${-direction.row}`,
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
