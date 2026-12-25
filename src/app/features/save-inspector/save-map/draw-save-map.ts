import { buildingCells } from '@content/machinery-spatial';
import { isTransportKind, materialPorts, portDirection } from '@content/transport';
import type { EnvironmentResources } from '@contracts/environment';
import { isItemStorage, POWER_SOURCE_KINDS } from '@contracts/factory';
import type { WorldDefinition } from '@contracts/world';
import {
  ENVIRONMENT_SAMPLE_METRES,
  environmentCellFromAddress,
  UNIFORM_LAND_SLOT,
} from '@core/environment-grid';
import { WORLD_CHUNK_METRES } from '@core/world-terrain';
import { fluidPorts } from '@content/environment';
import {
  mappedBuilding,
  type LinkMedium,
  type SavedFactory,
  type SavedThing,
} from '../save-factory';

/** Where the map is looking: the world position at its centre, and how large a metre is drawn. */
export interface MapView {
  readonly x: number;
  readonly z: number;
  readonly pixelsPerMetre: number;
}

/** One square metre covered by a thing, by its south-west corner. */
export interface MapTile {
  readonly x: number;
  readonly z: number;
}

export interface MapThing {
  readonly thing: SavedThing;
  /** Empty for things that are not built on the grid. */
  readonly tiles: readonly MapTile[];
  readonly x: number;
  readonly z: number;
  readonly colour: string;
  /** The way a belt leads. North and east are positive. */
  readonly arrow: { readonly x: number; readonly z: number } | null;
}

export interface MapScene {
  readonly things: readonly MapThing[];
  readonly byId: ReadonlyMap<string, MapThing>;
  readonly byTile: ReadonlyMap<string, MapThing>;
}

/** What each colour means, in the order the key lists them. */
export const MAP_COLOURS = {
  belt: { colour: '#7f97a6', label: 'Belts and sorters' },
  machine: { colour: '#e0b04c', label: 'Machines' },
  power: { colour: '#f1e1bd', label: 'Power' },
  water: { colour: '#5cb8d6', label: 'Water and land' },
  storage: { colour: '#a78bd0', label: 'Storage' },
  deposit: { colour: '#b5763f', label: 'Deposits' },
  other: { colour: '#8fa653', label: 'Player, vehicles and loose items' },
  attention: { colour: '#f08a65', label: 'Outlined: needs attention' },
} as const;

const ATTENTION = new Set([
  'no-power',
  'blocked',
  'incompatible',
  'missing-input',
  'depleted',
  'needs-restoration',
  'restricted',
]);

const LINKS: Readonly<Record<LinkMedium, string>> = {
  items: '#6be4d2',
  power: '#ffe08a',
  water: '#5cb8d6',
};

export const tileKey = (x: number, z: number): string => `${Math.floor(x)},${Math.floor(z)}`;

function colourOf({ type, entity }: SavedThing): string {
  if (entity.deposit) return MAP_COLOURS.deposit.colour;
  if (!entity.building) return MAP_COLOURS.other.colour;
  if (isTransportKind(type)) return MAP_COLOURS.belt.colour;
  if (isItemStorage(type)) return MAP_COLOURS.storage.colour;
  if (type === 'power-pylon' || (POWER_SOURCE_KINDS as readonly string[]).includes(type))
    return MAP_COLOURS.power.colour;
  const { input, output } = fluidPorts(type);
  return input.length || output.length || type === 'air-scrubber'
    ? MAP_COLOURS.water.colour
    : MAP_COLOURS.machine.colour;
}

/** Everything with a position, ready to draw and to find under the pointer. */
export function mapScene(factory: SavedFactory): MapScene {
  const byTile = new Map<string, MapThing>();
  const things = factory.things.flatMap((thing): MapThing[] => {
    const { position, entity } = thing;
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return [];
    const building = mappedBuilding(entity);
    // A building's position is the middle of its anchor tile, and construction tiles are 1 m.
    const tiles = building
      ? buildingCells(building).map((cell) => ({
          x: Math.floor(position.x) + cell.column - building.cell.column,
          z: Math.floor(position.z) + cell.row - building.cell.row,
        }))
      : [];
    const way =
      building?.buildingId === 'conveyor'
        ? portDirection(building, materialPorts('conveyor', entity.transport?.turn).output[0])
        : null;

    const centre = (axis: 'x' | 'z') =>
      tiles.length
        ? tiles.reduce((sum, tile) => sum + tile[axis] + 0.5, 0) / tiles.length
        : position[axis];

    const mapped: MapThing = {
      thing,
      tiles,
      x: centre('x'),
      z: centre('z'),
      colour: colourOf(thing),
      arrow: way && { x: way.column, z: way.row },
    };
    for (const tile of tiles) byTile.set(tileKey(tile.x, tile.z), mapped);
    return [mapped];
  });
  return { things, byId: new Map(things.map((mapped) => [mapped.thing.id, mapped])), byTile };
}

/** The view that fits everything built, or the player's surroundings in a new game. */
export function fittedView(scene: MapScene, width: number, height: number): MapView {
  const built = scene.things.filter(({ tiles }) => tiles.length);
  const player = scene.things.find(({ thing }) => thing.entity.kind === 'player');
  const shown = built.length ? built : player ? [player] : scene.things;
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, z } of shown) {
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, z);
    north = Math.max(north, z);
  }
  if (!shown.length) return { x: 0, z: 0, pixelsPerMetre: 1 };
  const margin = 12;
  return {
    x: (west + east) / 2,
    z: (south + north) / 2,
    pixelsPerMetre: clampScale(
      Math.min(width / (east - west + margin), height / (north - south + margin), 24),
    ),
  };
}

export const clampScale = (scale: number): number => Math.min(64, Math.max(0.25, scale));

export interface MapLayers {
  /** The map the save was made on, if it is the one this version ships. */
  readonly definition: WorldDefinition | null;
  readonly environment: EnvironmentResources | undefined;
  readonly links: boolean;
  readonly landHealth: boolean;
  readonly selected: string | null;
  readonly highlighted: ReadonlySet<string>;
}

/** Draw the save's world from above, with north at the top. */
export function drawMap(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  view: MapView,
  scene: MapScene,
  factory: SavedFactory,
  layers: MapLayers,
): void {
  const { pixelsPerMetre: scale } = view;

  const left = (x: number) => width / 2 + (x - view.x) * scale;

  const top = (z: number) => height / 2 - (z - view.z) * scale;

  /** A rectangle by its south-west corner, skipped when it is out of sight. */
  const fill = (x: number, z: number, across: number, deep: number) => {
    const [px, py, w, h] = [left(x), top(z + deep), across * scale, deep * scale];
    if (px < width && py < height && px + w > 0 && py + h > 0) context.fillRect(px, py, w, h);
  };

  context.fillStyle = '#091d2c';
  context.fillRect(0, 0, width, height);
  drawGround(context, layers, fill);

  const inSight = ({ x, z }: { x: number; z: number }) => {
    const margin = 6 * scale + 12;
    const [px, py] = [left(x), top(z)];
    return px > -margin && py > -margin && px < width + margin && py < height + margin;
  };

  const visible = scene.things.filter(inSight);
  const gap = scale > 6 ? 0.06 : 0;
  for (const mapped of visible) {
    context.fillStyle = mapped.colour;
    for (const tile of mapped.tiles) fill(tile.x + gap, tile.z + gap, 1 - gap * 2, 1 - gap * 2);
    if (!mapped.tiles.length) {
      context.beginPath();
      context.arc(left(mapped.x), top(mapped.z), Math.max(3, scale * 0.4), 0, Math.PI * 2);
      context.fill();
    }
    if (mapped.arrow && scale > 6)
      drawArrow(context, left(mapped.x), top(mapped.z), mapped.arrow, scale);
  }

  if (layers.links) {
    context.lineWidth = Math.max(1, scale * 0.08);
    for (const { from, to, medium } of factory.links) {
      const [a, b] = [scene.byId.get(from), scene.byId.get(to)];
      if (!a || !b || (!inSight(a) && !inSight(b))) continue;
      context.strokeStyle = LINKS[medium];
      context.beginPath();
      context.moveTo(left(a.x), top(a.z));
      context.lineTo(left(b.x), top(b.z));
      context.stroke();
    }
  }

  const outline = ({ tiles, x, z }: MapThing, colour: string, thickness: number) => {
    context.strokeStyle = colour;
    context.lineWidth = thickness;
    if (!tiles.length) {
      context.beginPath();
      context.arc(left(x), top(z), Math.max(6, scale * 0.6), 0, Math.PI * 2);
      context.stroke();
      return;
    }
    const west = Math.min(...tiles.map((tile) => tile.x));
    const east = Math.max(...tiles.map((tile) => tile.x)) + 1;
    const south = Math.min(...tiles.map((tile) => tile.z));
    const north = Math.max(...tiles.map((tile) => tile.z)) + 1;
    context.strokeRect(left(west), top(north), (east - west) * scale, (north - south) * scale);
  };

  for (const mapped of visible)
    if (ATTENTION.has(mapped.thing.status ?? '')) outline(mapped, MAP_COLOURS.attention.colour, 2);
  for (const mapped of visible)
    if (layers.highlighted.has(mapped.thing.id)) outline(mapped, '#ffffff', 2);
  const selected = scene.byId.get(layers.selected ?? '');
  if (selected) outline(selected, '#ffffff', 4);
}

function drawGround(
  context: CanvasRenderingContext2D,
  { definition, environment, landHealth }: MapLayers,
  fill: (x: number, z: number, across: number, deep: number) => void,
): void {
  if (!definition) return;
  const { origin, columns, rows, metresPerCell: size } = definition.grid;
  context.fillStyle = '#20394c';
  fill(origin.x, origin.z, columns * size, rows * size);
  if (landHealth)
    for (const [chunk, samples] of Object.entries(environment?.landscapeHealth ?? {}))
      for (const [slot, health] of Object.entries(samples)) {
        context.fillStyle = `rgb(143 166 83 / ${Math.min(1, health / 100)})`;
        if (slot === UNIFORM_LAND_SLOT) {
          const [column, row] = chunk.split(',').map(Number);
          const metres = WORLD_CHUNK_METRES;
          fill(origin.x + column * metres, origin.z + row * metres, metres, metres);
          continue;
        }
        const { cell, source } = environmentCellFromAddress(chunk, slot);
        if (source) continue;
        const metres = ENVIRONMENT_SAMPLE_METRES;
        fill(origin.x + cell.column * metres, origin.z + cell.row * metres, metres, metres);
      }
  context.fillStyle = '#2f6d88';
  for (const { runs } of definition.landscape?.water ?? [])
    for (const { column, row, length } of runs)
      fill(origin.x + column * size, origin.z + row * size, length * size, size);
}

function drawArrow(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  way: { readonly x: number; readonly z: number },
  scale: number,
): void {
  const reach = scale * 0.28;
  // Canvas Y points down the page and world Z points up it.
  const [dx, dy] = [way.x * reach, -way.z * reach];
  context.strokeStyle = '#091d2c';
  context.lineWidth = Math.max(1, scale * 0.1);
  context.beginPath();
  context.moveTo(x - dy, y + dx);
  context.lineTo(x + dx, y + dy);
  context.lineTo(x + dy, y - dx);
  context.stroke();
}
