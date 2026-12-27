import { isItemStorage, type PlaceableKind } from '@contracts/factory';
import type { MaterialPort, PortFacing } from '@contracts/transport';
import type { BuildingView, GridCell, QuarterTurn, WorldPosition } from '@contracts/world';
import type { WorldCollider } from '@core/world-collision';
import { cellKey, rotateOffset, transformOffset } from '@core/world-grid';

/**
 * The most a level foundation can stand above the ground beneath it, in metres. Neighbours share an
 * edge, so their ports can differ by this much and no more, and must still connect.
 */
export const MAX_PORT_STEP = 0.5;

/** Rows run south to north (+Z), with the occupied anchor at the first cell. */
const layouts = {
  'test-building': ['XXXX', 'XXXX'],
  extractor: ['XXX', 'XXX', 'XXX'],
  // The same shape as the first, so it can take over the same deposit and front belt.
  'deep-extractor': ['XXX', 'XXX', 'XXX'],
  recycler: ['XXX', 'XX.'],
  'basic-fabricator': ['XX', 'XX'],
  'medium-fabricator': ['XXX', 'XXX', 'XX.'],
  'advanced-fabricator': ['XXXX', 'XXXX', 'XXXX'],
  'coal-smelter': ['XXX', 'XXX', 'XXX'],
  smelter: ['XXX', 'XXX', 'XXX'],
  laboratory: ['XXX', 'XXX', '.X.'],
  'coal-generator': ['XXXX', 'XXXX', '.XX.'],
  battery: ['XXX'],
  'power-pylon': ['X'],
  'wind-turbine': ['XX', 'XX'],
  'solar-panel': ['XXX', 'XXX'],
  greenhouse: ['XXXX', 'XXXX', 'XXXX'],
  // The same shape as the first, so a better one can take over the same site, pipes and cables.
  'heated-greenhouse': ['XXXX', 'XXXX', 'XXXX'],
  glasshouse: ['XXXX', 'XXXX', 'XXXX'],
  'air-scrubber': ['XXX', 'XX.'],
  'water-pump': ['XX', 'XX'],
  'water-treatment': ['XXXX', 'XXXX', '.XXX'],
  'water-tank': ['XX', 'XX'],
  'item-storage': ['XX', 'XX'],
  'depot-storage': ['XXX', 'XXX', 'XXX'],
  'water-return': ['XX', 'XX'],
  'canning-station': ['XX', 'XX'],
  nursery: ['XXX', 'XXX', 'XXX'],
  conveyor: ['X'],
  sorter: ['X'],
  pipe: ['X'],
  'pipe-junction': ['X'],
  // Deployment footprint only: once placed, a vehicle is a free physics body, not a building.
  'scrap-buggy': ['XX', 'XX', 'XX'],
} satisfies Record<PlaceableKind | 'test-building', readonly string[]>;

type BuildingKind = keyof typeof layouts;
type Placement = Pick<BuildingView, 'buildingId' | 'cell' | 'rotation'>;
type Pose = Pick<BuildingView, 'position' | 'rotation'>;

interface Rectangle {
  column: number;
  row: number;
  width: number;
  depth: number;
}

export const PORT_DIRECTIONS: Readonly<Record<PortFacing, GridCell>> = {
  front: { column: 0, row: 1 },
  right: { column: 1, row: 0 },
  back: { column: 0, row: -1 },
  left: { column: -1, row: 0 },
};

function rotateCell(cell: GridCell, rotation: QuarterTurn): GridCell {
  const [column, row] = rotateOffset(cell.column, cell.row, rotation);
  return { column, row };
}

function translate(cell: GridCell, offset: GridCell): GridCell {
  return { column: cell.column + offset.column, row: cell.row + offset.row };
}

function rectangles(cells: readonly GridCell[]): Rectangle[] {
  const remaining = new Set(cells.map(cellKey));

  const has = (column: number, row: number) => remaining.has(cellKey({ column, row }));

  const result: Rectangle[] = [];
  for (const { column, row } of cells) {
    if (!has(column, row)) continue;
    let width = 1;
    let depth = 1;
    while (has(column + width, row)) width++;
    while (Array.from({ length: width }, (_, x) => has(column + x, row + depth)).every(Boolean))
      depth++;
    for (let z = 0; z < depth; z++)
      for (let x = 0; x < width; x++)
        remaining.delete(cellKey({ column: column + x, row: row + z }));
    result.push({ column, row, width, depth });
  }
  return result;
}

function makeSpatial(kind: BuildingKind) {
  const rows = layouts[kind];
  const cells = rows.flatMap((row, z) =>
    Array.from(row).flatMap((mark, x) => (mark === 'X' ? [{ column: x, row: z }] : [])),
  );
  const occupied = new Set(cells.map(cellKey));
  const connected = new Set<string>();
  const pending: GridCell[] = [{ column: 0, row: 0 }];
  for (const cell of pending) {
    const key = cellKey(cell);
    if (!occupied.has(key) || connected.has(key)) continue;
    connected.add(key);
    pending.push(...Object.values(PORT_DIRECTIONS).map((direction) => translate(cell, direction)));
  }
  if (!cells.length || connected.size !== cells.length || occupied.size !== cells.length)
    throw new Error(`Invalid occupied cells for ${kind}`);

  const footprint = { width: Math.max(...rows.map((row) => row.length)), depth: rows.length };

  const edges = (facing: PortFacing) => {
    const direction = PORT_DIRECTIONS[facing];
    const exposed = cells.filter((cell) => !occupied.has(cellKey(translate(cell, direction))));
    const extreme = Math.max(
      ...exposed.map((cell) => cell.column * direction.column + cell.row * direction.row),
    );
    const centre = (direction.column ? footprint.depth - 1 : footprint.width - 1) / 2;

    const lateral = (cell: GridCell) => (direction.column ? cell.row : cell.column);

    return exposed
      .filter((cell) => cell.column * direction.column + cell.row * direction.row === extreme)
      .sort((a, b) => Math.abs(lateral(a) - centre) - Math.abs(lateral(b) - centre));
  };

  const ports = {
    front: edges('front')[0],
    right: edges('right')[0],
    back: edges('back')[0],
    left: edges('left')[0],
    'back-2': edges('back')[1],
  };
  const collides = kind !== 'pipe' && kind !== 'pipe-junction' && kind !== 'conveyor';
  const rotations = ([0, 1, 2, 3] as const).map((turn) =>
    cells.map((cell) => rotateCell(cell, turn)),
  );
  return {
    footprint,
    ports,
    rotations,
    cursorOffsets: rotations.map((cells) => {
      const columns = cells.map(({ column }) => column);
      const rows = cells.map(({ row }) => row);
      return {
        column: Math.floor((Math.min(...columns) + Math.max(...columns)) / 2),
        row: Math.floor((Math.min(...rows) + Math.max(...rows)) / 2),
      };
    }),
    solids: collides ? rectangles(cells) : [],
    // The prototype solar array projects west of the anchor cell above the ground.
    clearance: kind === 'solar-panel' ? [{ column: -1, row: 0 }] : [],
    shoreline: kind === 'water-pump' || kind === 'water-return',
    height: kind === 'test-building' ? 1.2 : 1.5,
  };
}

export const MACHINERY_SPATIAL = Object.fromEntries(
  (Object.keys(layouts) as BuildingKind[]).map((kind) => [kind, makeSpatial(kind)]),
) as Readonly<Record<BuildingKind, ReturnType<typeof makeSpatial>>>;

export function buildingCells(building: Placement): GridCell[] {
  return MACHINERY_SPATIAL[building.buildingId].rotations[building.rotation].map((offset) =>
    translate(building.cell, offset),
  );
}

/** Convert the tile under the pointer to the stored model origin. */
export function placementAnchor(
  kind: BuildingKind,
  cursor: GridCell,
  rotation: QuarterTurn,
): GridCell {
  const offset = MACHINERY_SPATIAL[kind].cursorOffsets[rotation];
  return { column: cursor.column - offset.column, row: cursor.row - offset.row };
}

export function placementCursor(building: Placement): GridCell {
  return translate(
    building.cell,
    MACHINERY_SPATIAL[building.buildingId].cursorOffsets[building.rotation],
  );
}

export function clearanceCells(building: Placement): GridCell[] {
  return MACHINERY_SPATIAL[building.buildingId].clearance.map((offset) =>
    translate(building.cell, rotateCell(offset, building.rotation)),
  );
}

export function buildingColliders(
  building: Pose & Pick<BuildingView, 'buildingId'>,
): WorldCollider[] {
  const { solids, height } = MACHINERY_SPATIAL[building.buildingId];
  const sideways = building.rotation % 2 !== 0;
  const inset = building.buildingId === 'sorter' ? 0.08 : 0;
  return solids.map(({ column, row, width, depth }) => ({
    shape: 'box',
    width: (sideways ? depth : width) - inset,
    depth: (sideways ? width : depth) - inset,
    height,
    center: transformOffset(
      building.position,
      {
        x: column + (width - 1) / 2,
        y: height / 2,
        z: row + (depth - 1) / 2,
      },
      building.rotation,
    ),
  }));
}

export function portFacing(port: MaterialPort): PortFacing {
  return port === 'back-2' ? 'back' : port;
}

export function buildingPort(building: BuildingView, id: MaterialPort, height = 0.55) {
  const local = MACHINERY_SPATIAL[building.buildingId].ports[id];
  if (!local) return null;
  const facing = PORT_DIRECTIONS[portFacing(id)];
  const direction = rotateCell(facing, building.rotation);
  const cell = translate(building.cell, rotateCell(local, building.rotation));
  return {
    cell,
    direction,
    position: transformOffset(
      building.position,
      {
        x: local.column + facing.column / 2,
        y: height + (building.rise ?? 0) * (local.row + facing.row / 2),
        z: local.row + facing.row / 2,
      },
      building.rotation,
    ),
  };
}

export function shorelinePosition(building: BuildingView): WorldPosition | null {
  if (!MACHINERY_SPATIAL[building.buildingId].shoreline) return null;
  const port = buildingPort(building, 'front', 0)!;
  return {
    x: port.position.x + port.direction.column * 0.01,
    y: port.position.y,
    z: port.position.z + port.direction.row * 0.01,
  };
}

export function powerTerminalPosition(building: Pose): WorldPosition {
  return transformOffset(building.position, { x: -0.48, y: 1, z: -0.48 }, building.rotation);
}

/** Height at which a pylon carries cables to other pylons, clear of buildings and vehicles. */
export const PYLON_SPAN_HEIGHT = 6;

type Terminal = Pose & Pick<BuildingView, 'buildingId'>;

/** Only a cable between two pylons hangs from their masts; any other uses ground terminals. */
export const isPylonSpan = (a: Terminal, b: Terminal): boolean =>
  a.buildingId === 'power-pylon' && b.buildingId === 'power-pylon';

/** Where a cable between two buildings is attached at each end. */
export function cableEnds(from: Terminal, to: Terminal): readonly [WorldPosition, WorldPosition] {
  if (!isPylonSpan(from, to)) return [powerTerminalPosition(from), powerTerminalPosition(to)];

  const top = ({ position }: Terminal) => ({ ...position, y: position.y + PYLON_SPAN_HEIGHT });

  return [top(from), top(to)];
}

export function hasPowerTerminal(kind: BuildingKind): boolean {
  return (
    kind !== 'test-building' &&
    kind !== 'conveyor' &&
    kind !== 'sorter' &&
    !isItemStorage(kind) &&
    kind !== 'scrap-buggy' &&
    kind !== 'pipe' &&
    kind !== 'pipe-junction'
  );
}
