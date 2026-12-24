import type { Garden, LandHabitat } from '@contracts/environment';
import type { TreeCorridor, WorldDefinition, WorldPosition } from '@contracts/world';
import { environmentCell } from './environment-grid';
import { landSample, terrainProfile } from './land-ecology';
import { scatterFits, terrainHash, terrainSeed } from './terrain-scatter';
import {
  assertTreeAreas,
  TREE_AREA_METRES,
  treeAreaMap,
  type TreeArea,
  type TreeAreaMap,
} from './tree-areas';
import { terrainHeight, terrainWaterAt, WORLD_CHUNK_METRES } from './world-terrain';

type Point = Pick<WorldPosition, 'x' | 'z'>;

/** A place where recovered land grows one tree. */
export interface TreeSite extends WorldPosition {
  readonly yaw: number;
  /** Full-grown height and crown radius in metres. */
  readonly height: number;
  readonly radius: number;
  /** Stands in a garden, where trees start growing sooner. */
  readonly garden?: true;
}

interface TreeLayout {
  readonly corridors: readonly TreeCorridor[];
  readonly areas?: TreeAreaMap;
}

const layouts = new WeakMap<WorldDefinition, TreeLayout>();
const nothing: ReadonlySet<number> = new Set();

function treeLayout(world: WorldDefinition): TreeLayout {
  const cached = layouts.get(world);
  if (cached) return cached;
  const { grid } = world;
  const { corridors = [], areas } = world.trees ?? {};

  const tiles = (cells: number) => (cells * grid.metresPerCell) / TREE_AREA_METRES;

  if (areas) assertTreeAreas(areas, tiles(grid.columns), tiles(grid.rows));
  const layout = { corridors, areas: areas && treeAreaMap(areas, grid.origin) };
  layouts.set(world, layout);
  return layout;
}

export function projection(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  return ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1);
}

export function distanceAlong(p: Point, a: Point, b: Point, t: number): number {
  return Math.hypot(p.x - a.x - (b.x - a.x) * t, p.z - a.z - (b.z - a.z) * t);
}

/** Share of its full height a tree has reached, from land health between 0 and 1. */
export function treeGrowth(health: number, garden?: true): number {
  return Math.max(0, Math.min(1, garden ? (health - 0.5) * 2 : (health - 0.9) * 10));
}

/** The garden a place belongs to: the one with the nearest centre, of those that reach it. */
export function gardenAt(gardens: readonly Garden[], x: number, z: number): Garden | undefined {
  let nearest: Garden | undefined;
  let closest = Infinity;
  for (const garden of gardens) {
    const distance = Math.hypot(garden.x - x, garden.z - z);
    if (distance > garden.radius || distance >= closest) continue;
    nearest = garden;
    closest = distance;
  }
  return nearest;
}

/** Whether a garden reaches into the 64 m patch with this corner. */
export function gardenTouchesPatch(
  { x, z, radius }: Garden,
  left: number,
  bottom: number,
): boolean {
  const nearestX = Math.max(left, Math.min(left + WORLD_CHUNK_METRES, x)),
    nearestZ = Math.max(bottom, Math.min(bottom + WORLD_CHUNK_METRES, z));
  return Math.hypot(nearestX - x, nearestZ - z) <= radius;
}

/** Growth at which a tree is over a metre tall and its trunk turns solid. */
export const SOLID_TREE_GROWTH = 0.5;

/** Trunk radius of the tree model as a share of its height. */
export const TRUNK_RADIUS_SHARE = 0.05;

/** Trees keep a metre between their crowns and anything built. */
export function treeHasRoom(
  tree: TreeSite,
  world: WorldDefinition,
  blocked: Pick<ReadonlySet<number>, 'has'>,
): boolean {
  return scatterFits({ x: tree.x, z: tree.z, radius: tree.radius + 1 }, world, blocked);
}

/**
 * Trees stand in 10 m squares: one anywhere, plus one in each of 3 × 3 plots in a garden or a
 * painted forest.
 */
const SQUARE = 10;
const PLOTS = 3;
const PLOT = SQUARE / PLOTS;
const SQUARES_PER_PATCH = Math.ceil(WORLD_CHUNK_METRES / SQUARE) + 1;

export const MAX_TREES_PER_PATCH = SQUARES_PER_PATCH ** 2 * (1 + PLOTS ** 2);

/** Trunks closer than this read as one tree. */
const FOREST_SPACING = 2;

/** Open ground around the greenhouse at the middle of a garden, for walking and wiring. */
const GARDEN_CLEARING = 5;

/** The share of candidates that grow in a garden, which is thickest in its inner half. */
function gardenChance(garden: Garden, x: number, z: number, area: TreeArea | undefined): number {
  if (area === 'forest' || area === 'meadow') return treeChance('valley', area);
  return Math.hypot(garden.x - x, garden.z - z) <= garden.radius / 2 ? 0.8 : 0.5;
}

/** The share of candidates that grow. Painted areas also take trees onto high ground. */
function treeChance(habitat: LandHabitat, area: TreeArea | undefined): number {
  const shoreline = habitat === 'shoreline';
  switch (area) {
    case 'forest':
      return 0.9;
    case 'path':
      return shoreline ? 0.1 : 0.2;
    case 'meadow':
      return 0;
    default:
      return habitat === 'highland' ? 0 : shoreline ? 0.22 : 0.5;
  }
}

/** Every tree that recovered land grows in one 64 m patch. Presentation and collision share it. */
export function treeSites(
  world: WorldDefinition,
  left: number,
  bottom: number,
  gardens: readonly Garden[] = [],
): TreeSite[] {
  const near = gardens.filter((garden) => gardenTouchesPatch(garden, left, bottom));
  const { corridors, areas } = treeLayout(world);
  const seed = terrainSeed(world.id);
  const { origin } = world.grid;
  const sites: TreeSite[] = [];

  /** Only the patch that owns a position can grow a tree there. */
  function grow(x: number, z: number, random: (i: number) => number) {
    if (
      x < left ||
      x >= left + WORLD_CHUNK_METRES ||
      z < bottom ||
      z >= bottom + WORLD_CHUNK_METRES
    )
      return;
    const land = landSample(world, environmentCell(world, x, z));
    if (!land) return;
    const area = areas?.at(x, z);
    const garden = gardenAt(near, x, z);
    const chance = garden ? gardenChance(garden, x, z, area) : treeChance(land.habitat, area);
    if (random(2) >= chance) return;
    if (garden && Math.hypot(garden.x - x, garden.z - z) < GARDEN_CLEARING) return;
    const height = 2 + random(3),
      radius = height * 0.45;
    if (
      Math.hypot(x - world.spawn.x, z - world.spawn.z) < radius + 2 ||
      terrainProfile(world, x, z).length > 1.065 ||
      terrainWaterAt(world, x, z) ||
      !scatterFits({ x, z, radius }, world, nothing)
    )
      return;
    const p = { x, z };
    if (
      corridors.some((line) =>
        line.some((b, i) => {
          if (!i) return false;
          const a = line[i - 1];
          return distanceAlong(p, a, b, Math.max(0, Math.min(1, projection(p, a, b)))) < 2 + radius;
        }),
      )
    )
      return;
    sites.push({
      x,
      z,
      y: terrainHeight(world, x, z),
      radius,
      height,
      yaw: random(4) * Math.PI * 2,
      ...(garden ? { garden: true } : {}),
    });
  }

  for (
    let row = Math.floor((bottom - origin.z) / SQUARE);
    row * SQUARE + origin.z < bottom + WORLD_CHUNK_METRES;
    row++
  ) {
    for (
      let col = Math.floor((left - origin.x) / SQUARE);
      col * SQUARE + origin.x < left + WORLD_CHUNK_METRES;
      col++
    ) {
      const random = (i: number) => terrainHash(col, row, seed ^ (31337 + i * 7919));

      const x = origin.x + col * SQUARE + 1.5 + random(0) * 7,
        z = origin.z + row * SQUARE + 1.5 + random(1) * 7;
      grow(x, z, random);
      if (!areas && !near.length) continue;

      for (let plot = 0; plot < PLOTS ** 2; plot++) {
        const plotColumn = col * PLOTS + (plot % PLOTS),
          plotRow = row * PLOTS + Math.floor(plot / PLOTS);

        const forest = (i: number) => terrainHash(plotColumn, plotRow, seed ^ (60493 + i * 7919));

        const plotX = origin.x + (plotColumn + 0.24 + forest(0) * 0.52) * PLOT,
          plotZ = origin.z + (plotRow + 0.24 + forest(1) * 0.52) * PLOT;
        if (
          (areas?.at(plotX, plotZ) === 'forest' || gardenAt(near, plotX, plotZ)) &&
          Math.hypot(plotX - x, plotZ - z) >= FOREST_SPACING
        )
          grow(plotX, plotZ, forest);
      }
    }
  }
  return sites;
}
