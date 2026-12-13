import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import type {
  AuthoredWater,
  GridCell,
  QuarterTurn,
  WorldDefinition,
} from '../../src/contracts/world.ts';
import { cellKey, CONSTRUCTION_METRES_PER_CELL } from '../../src/core/world-grid.ts';
import type { ConstructionIndex } from '../../src/simulation/construction.ts';

const equipment = ['water-pump', 'water-return'] as const;
const rotations: readonly QuarterTurn[] = [0, 1, 2, 3];
const MIN_CAPACITY_AUDIT_AREA_M2 = 2_300;
const TARGET_AREA_PER_SITE_M2 = 460;

interface Site {
  readonly cell: GridCell;
  readonly rotation: QuarterTurn;
  readonly reserved: ReadonlySet<string>;
}

interface UsableSource {
  readonly id: string;
  readonly pump: Site;
  readonly return: Site;
  readonly capacityWarning?: string;
}

type SourceAccess = UsableSource | { id: string; reason: string };

// The Node authoring CLI uses the game's placement rules through the same loader as the local
// diagnostics. This resolves the runtime's tsconfig aliases and TypeScript parameter properties.
const modules = createJiti(import.meta.url, {
  tsconfigPaths: fileURLToPath(new URL('../../tsconfig.json', import.meta.url)),
  fsCache: false,
});

function placementRules() {
  return Promise.all([
    modules.import<typeof import('../../src/simulation/construction.ts')>(
      '../../src/simulation/construction.ts',
    ),
    modules.import<typeof import('../../src/simulation/factory-placement.ts')>(
      '../../src/simulation/factory-placement.ts',
    ),
    modules.import<typeof import('../../src/content/machinery-spatial.ts')>(
      '../../src/content/machinery-spatial.ts',
    ),
  ]);
}

type PlacementRules = Awaited<ReturnType<typeof placementRules>>;

function anchorBounds(source: AuthoredWater, grid: WorldDefinition['grid'], margin: number) {
  let left = grid.columns;
  let right = 0;
  let bottom = grid.rows;
  let top = 0;
  for (const { column, row, length } of source.runs) {
    left = Math.min(left, column);
    right = Math.max(right, column + length);
    bottom = Math.min(bottom, row);
    top = Math.max(top, row + 1);
  }
  const scale = grid.metresPerCell / CONSTRUCTION_METRES_PER_CELL;
  return {
    left: Math.max(0, left * scale - margin),
    right: Math.min(grid.columns * scale, right * scale + margin),
    bottom: Math.max(0, bottom * scale - margin),
    top: Math.min(grid.rows * scale, top * scale + margin),
  };
}

function reserve(occupied: Set<string>, site: Site): boolean {
  for (const cell of site.reserved) if (occupied.has(cell)) return false;
  for (const cell of site.reserved) occupied.add(cell);
  return true;
}

/** Try both shoreline sweep directions. Every counted site can be used simultaneously. */
function packedSiteCount(
  pumps: ReadonlyMap<string, Site>,
  returns: ReadonlyMap<string, Site>,
  target: number,
) {
  const sites = [...new Map([...pumps, ...returns])];
  let best = 0;
  for (const order of [sites, [...sites].reverse()]) {
    const occupied = new Set<string>();
    let count = 0;
    let hasPump = false;
    let hasReturn = false;
    for (const [footprint, site] of order) {
      if (!reserve(occupied, site)) continue;
      count++;
      hasPump ||= pumps.has(footprint);
      hasReturn ||= returns.has(footprint);
      if (count >= target && hasPump && hasReturn) return count;
    }
    if (hasPump && hasReturn) best = Math.max(best, count);
  }
  return best;
}

function sourceAccess(
  source: AuthoredWater,
  index: ConstructionIndex,
  rules: PlacementRules,
): SourceAccess {
  const [
    { makeBuilding, landscapeShoreline, SHORELINE_REACH_METRES },
    { checkConstructionSite },
    { MACHINERY_SPATIAL },
  ] = rules;
  const world = index.definition;
  const area =
    source.runs.reduce((tiles, run) => tiles + run.length, 0) * world.grid.metresPerCell ** 2;
  const target = area >= MIN_CAPACITY_AUDIT_AREA_M2 ? Math.ceil(area / TARGET_AREA_PER_SITE_M2) : 0;
  const width = Math.max(
    ...equipment.map((kind) => {
      const { width, depth } = MACHINERY_SPATIAL[kind].footprint;
      return Math.max(width, depth);
    }),
  );
  // Banked water can extend one authored tile beyond its runs. The remaining margin covers
  // a turned machine's footprint and its front port's reach in either direction.
  const margin = Math.ceil(
    (world.grid.metresPerCell + SHORELINE_REACH_METRES) / CONSTRUCTION_METRES_PER_CELL + width,
  );
  const { left, right, bottom, top } = anchorBounds(source, world.grid, margin);
  const pumps = new Map<string, Site>();
  const returns = new Map<string, Site>();
  let pair: UsableSource | undefined;
  const occupied = new Set<string>();
  let capacity = 0;
  for (let row = bottom; row < top; row++) {
    for (let column = left; column < right; column++) {
      const cell = { column, row };
      for (const rotation of rotations) {
        for (const kind of equipment) {
          const building = makeBuilding(world, kind, kind, cell, rotation);
          const site = checkConstructionSite(index, building, () => true);
          if (!site.valid || landscapeShoreline(world, building)?.id !== source.id) continue;
          const reserved = new Set([...site.cells, ...(site.clearanceCells ?? [])].map(cellKey));
          const footprint = [...reserved].sort().join('|');
          const candidate = { cell, rotation, reserved };
          const current = kind === 'water-pump' ? pumps : returns;
          if (current.has(footprint)) continue;
          current.set(footprint, candidate);
          if (pair) {
            if (reserve(occupied, candidate)) capacity++;
            if (capacity >= target) return pair;
            continue;
          }
          const others = kind === 'water-pump' ? returns : pumps;
          for (const other of others.values()) {
            if ([...reserved].some((key) => other.reserved.has(key))) continue;
            pair =
              kind === 'water-pump'
                ? { id: source.id, pump: candidate, return: other }
                : { id: source.id, pump: other, return: candidate };
            break;
          }
          if (!pair) continue;
          if (!target) return pair;
          reserve(occupied, pair.pump);
          reserve(occupied, pair.return);
          capacity = 2;
        }
      }
    }
  }
  if (pair) {
    capacity = Math.max(capacity, packedSiteCount(pumps, returns, target));
    return capacity >= target
      ? pair
      : {
          ...pair,
          capacityWarning: `Found ${capacity} non-overlapping pump or return sites at ${source.id} (${area.toLocaleString('en-AU')} m²). The recommended minimum is ${target}.`,
        };
  }
  let reason = 'no separate sites for a pump and a return';
  if (!pumps.size && !returns.size) reason = 'no valid pump or return site on the shoreline';
  else if (!pumps.size) reason = 'no valid pump site on the shoreline';
  else if (!returns.size) reason = 'no valid return site on the shoreline';
  return { id: source.id, reason };
}

export async function checkWaterInfrastructure(world: WorldDefinition, requireWater = true) {
  const sources = world.landscape?.water ?? [];
  if (!sources.length) {
    if (requireWater)
      throw new Error('This Game scene has no water sources for pumps and returns.');
    return { sourceCount: 0, accessible: [], warnings: [] };
  }
  const rules = await placementRules();
  const [{ ConstructionIndex }] = rules;
  const index = new ConstructionIndex(world);
  const results = sources.map((source) => sourceAccess(source, index, rules));
  const accessible = results.filter((source) => 'pump' in source);
  const warnings = results
    .filter((source) => 'reason' in source)
    .map(({ id, reason }) => `Water source ${id} has ${reason}.`);
  if (!accessible.length)
    throw new Error(`No water source supports a pump and a return. ${warnings.join(' ')}`);
  for (const source of accessible)
    if (source.capacityWarning) warnings.push(source.capacityWarning);
  return { sourceCount: sources.length, accessible, warnings };
}
