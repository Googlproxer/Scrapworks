import type {
  BeltUnit,
  ConveyorTurn,
  MaterialPort,
  TransportData,
  TransportKind,
  PortFacing,
} from '../contracts/transport';
import type { BuildingView, GridCell, QuarterTurn } from '../contracts/world';
import { ANY_TRANSPORT_FILTER } from '../contracts/transport';
import { isItemStorage } from '../contracts/factory';
import { buildingPort, MAX_PORT_STEP, PORT_DIRECTIONS, portFacing } from './machinery-spatial';
import { rotateOffset } from '@core/world-grid';

/** One metre of travel at 4 m/s, with a separate 2 items/s edge cadence. */
export const TRANSPORT_SETTINGS = Object.freeze({
  capacity: 2,
  sorterCapacity: 4,
  speedMetresPerSecond: 4,
  intervalTicks: 10,
});

export const MATERIAL_PORTS: readonly PortFacing[] = ['front', 'right', 'back', 'left'];

export const SORTER_OUTPUTS = ['left', 'right', 'front'] as const;

/** Belt states in the order a save frame numbers them. */
export const TRANSPORT_STATUSES = [
  'idle',
  'moving',
  'blocked',
  'disconnected',
  'incompatible',
] as const;

export const CONVEYOR_TURNS: readonly ConveyorTurn[] = ['straight', 'left', 'right'];

export const isTransportKind = (value: unknown): value is TransportKind =>
  value === 'conveyor' || value === 'sorter';

export const isMaterialPort = (value: unknown): value is MaterialPort =>
  value === 'back-2' || MATERIAL_PORTS.includes(value as PortFacing);

export const isConveyorTurn = (value: unknown): value is ConveyorTurn =>
  CONVEYOR_TURNS.includes(value as ConveyorTurn);

export const emptyTransport = (): TransportData => ({
  turn: 'straight',
  filters: [null, null, null],
  units: [],
  status: 'idle',
});

export function materialPorts(
  kind: BuildingView['buildingId'],
  turn: ConveyorTurn = 'straight',
): { input: readonly MaterialPort[]; output: readonly MaterialPort[] } {
  if (kind === 'conveyor') return { input: ['back'], output: [conveyorExit(turn)] };
  if (kind === 'sorter') return { input: ['back'], output: SORTER_OUTPUTS };
  if (isItemStorage(kind)) return { input: ['back', 'left', 'right'], output: ['front'] };
  if (kind === 'extractor') return { input: [], output: ['front'] };
  // One connection carries 120 items a minute and this makes up to 240, so it has two.
  if (kind === 'deep-extractor') return { input: [], output: ['front', 'back'] };
  if (kind === 'laboratory' || kind === 'coal-generator')
    return { input: MATERIAL_PORTS, output: [] };
  if (kind === 'recycler' || kind === 'advanced-fabricator')
    return { input: ['back', 'back-2', 'left', 'right'], output: ['front'] };
  if (
    kind === 'basic-fabricator' ||
    kind === 'medium-fabricator' ||
    kind === 'coal-smelter' ||
    kind === 'smelter' ||
    kind === 'nursery'
  )
    return { input: ['back', 'left', 'right'], output: ['front'] };
  return { input: [], output: [] };
}

export const conveyorExit = (turn: ConveyorTurn): PortFacing =>
  turn === 'straight' ? 'front' : turn;

const TURN_OFFSET: Readonly<Record<ConveyorTurn, number>> = { straight: 0, right: -1, left: 1 };

/** Where a segment with this exit and turn takes its feed from, and the rotation that gives it. */
function approach(cell: GridCell, exit: QuarterTurn, turn: ConveyorTurn) {
  const rotation = ((exit + TURN_OFFSET[turn] + 4) % 4) as QuarterTurn;
  const direction = portDirection({ rotation }, 'front');
  const neighbour = { column: cell.column - direction.column, row: cell.row - direction.row };
  return { rotation, direction, neighbour };
}

/**
 * The requested rotation always sets the exit. A lone feed from one side bends the new belt.
 * With a feed behind, or on both sides, it stays straight and the side feeds join it.
 */
export function conveyorPlacement(
  cell: GridCell,
  exit: QuarterTurn,
  buildingAt: (cell: GridCell) => BuildingView | undefined,
  turnOf: (id: string) => ConveyorTurn,
): { rotation: QuarterTurn; turn: ConveyorTurn } {
  const fed = (turn: ConveyorTurn) => {
    const { direction, neighbour } = approach(cell, exit, turn);
    const feeder = buildingAt(neighbour);
    if (!feeder) return false;
    return materialPorts(feeder.buildingId, turnOf(feeder.id)).output.some((output) => {
      const port = buildingPort(feeder, output);
      return (
        port?.direction.column === direction.column &&
        port.direction.row === direction.row &&
        port.cell.column === neighbour.column &&
        port.cell.row === neighbour.row
      );
    });
  };

  const right = fed('right');
  const turn = fed('straight') || right === fed('left') ? 'straight' : right ? 'right' : 'left';
  return { rotation: approach(cell, exit, turn).rotation, turn };
}

/** Keep the aimed exit and try the opposite side, then the two possible corners. */
export function snapPlacementTurn(
  cell: GridCell,
  exit: QuarterTurn,
  connects: (neighbour: GridCell, direction: GridCell, rotation: QuarterTurn) => boolean,
): { rotation: QuarterTurn; turn: ConveyorTurn } {
  for (const turn of ['straight', 'right', 'left'] as const) {
    const { rotation, direction, neighbour } = approach(cell, exit, turn);
    if (connects(neighbour, direction, rotation)) return { rotation, turn };
  }
  return { rotation: exit, turn: 'straight' };
}

export function portDirection(
  building: Pick<BuildingView, 'rotation'>,
  port: MaterialPort,
): { column: number; row: number } {
  const facing = PORT_DIRECTIONS[portFacing(port)];
  const [column, row] = rotateOffset(facing.column, facing.row, building.rotation);
  return { column, row };
}

/** Whether two ports meet across a shared edge, allowing for the step between their foundations. */
export function facingPorts(
  a: BuildingView,
  output: MaterialPort,
  b: BuildingView,
  input: MaterialPort,
  height = 0.55,
): boolean {
  const from = buildingPort(a, output, height),
    to = buildingPort(b, input, height);
  return (
    a.id !== b.id &&
    !!from &&
    !!to &&
    from.cell.column + from.direction.column === to.cell.column &&
    from.cell.row + from.direction.row === to.cell.row &&
    from.direction.column === -to.direction.column &&
    from.direction.row === -to.direction.row &&
    Math.abs(from.position.y - to.position.y) < MAX_PORT_STEP + 1e-9
  );
}

export function transportTravelTicks(turn: ConveyorTurn, stepSeconds = 0.05, rise = 0): number {
  const metres = turn === 'straight' ? Math.hypot(1, rise) : Math.SQRT1_2;
  return Math.ceil(metres / (TRANSPORT_SETTINGS.speedMetresPerSecond * stepSeconds));
}

/** How far along its belt an item is, from zero to one. */
export const transitProgress = (
  { arrives }: Pick<BeltUnit, 'arrives'>,
  travelTicks: number,
  tick: number,
): number => 1 - Math.max(0, arrives - tick) / travelTicks;

export const transportCapacity = (kind: BuildingView['buildingId']): number =>
  kind === 'sorter' ? TRANSPORT_SETTINGS.sorterCapacity : TRANSPORT_SETTINGS.capacity;

export const matchesTransportFilter = (filter: string | null | undefined, item: string): boolean =>
  filter === item || filter === ANY_TRANSPORT_FILTER;

export function uniqueTransportFilters(filters: readonly (string | null)[]): boolean {
  const items = filters.filter((filter) => filter !== null && filter !== ANY_TRANSPORT_FILTER);
  return new Set(items).size === items.length;
}

export const lanePort = (lane: number): MaterialPort => SORTER_OUTPUTS[lane];
