import type { Garden, LandscapeHealthChunks } from '@contracts/environment';
import type { DepositView, WorldDefinition, WorldPosition } from '@contracts/world';
import { environmentCell, sampleHealth } from '@core/environment-grid';
import { terrainBlockedCells } from '@core/terrain-scatter';
import {
  SOLID_TREE_GROWTH,
  treeGrowth,
  treeHasRoom,
  treeSites,
  type TreeSite,
} from '@core/tree-sites';
import { chunkAt, worldChunkKey, WORLD_CHUNK_METRES } from '@core/world-terrain';
import type { ConstructionIndex } from './construction';

/** Trunks are solid this close to anything that moves: seconds of driving at top speed. */
const REACH = 20;

/** Ticks between looks at what has grown and who has moved. */
export const TREE_CHECK_TICKS = 10;

/** Patches of tree positions worth keeping when nothing is near them any more. */
const MAX_IDLE_PATCHES = 32;

/** Finds the grown trees around moving things, by the same rules that draw them. */
export class TreeCollision {
  private readonly patches = new Map<string, readonly TreeSite[]>();
  private deposits: ReadonlySet<number> = new Set();
  private gardens?: readonly Garden[];
  private readonly blocked = { has: (tile: number) => this.occupied(tile) };

  public constructor(
    private readonly definition: WorldDefinition,
    private readonly construction: () => ConstructionIndex,
  ) {}

  /** Trees keep clear of deposits until they are used up. */
  public setDeposits(deposits: readonly DepositView[]): void {
    this.deposits = terrainBlockedCells(this.definition, deposits);
  }

  public near(
    movers: readonly WorldPosition[],
    health: LandscapeHealthChunks,
    gardens?: readonly Garden[],
  ): TreeSite[] {
    if (gardens !== this.gardens) {
      this.gardens = gardens;
      this.patches.clear();
    }
    const { origin } = this.definition.grid;
    const used = new Set<string>();
    const trees = new Set<TreeSite>();
    for (const { x, z } of movers) {
      const first = chunkAt(x - REACH, z - REACH, origin),
        last = chunkAt(x + REACH, z + REACH, origin);
      for (let row = first.row; row <= last.row; row++)
        for (let column = first.column; column <= last.column; column++) {
          const key = worldChunkKey({ column, row });
          used.add(key);
          for (const tree of this.patch(key, column, row))
            if (Math.hypot(tree.x - x, tree.z - z) <= REACH && this.solid(tree, health))
              trees.add(tree);
        }
    }
    if (this.patches.size > used.size + MAX_IDLE_PATCHES)
      for (const key of this.patches.keys()) if (!used.has(key)) this.patches.delete(key);
    return [...trees];
  }

  private patch(key: string, column: number, row: number): readonly TreeSite[] {
    let sites = this.patches.get(key);
    if (!sites) {
      const { origin } = this.definition.grid;
      sites = treeSites(
        this.definition,
        origin.x + column * WORLD_CHUNK_METRES,
        origin.z + row * WORLD_CHUNK_METRES,
        this.gardens,
      );
      this.patches.set(key, sites);
    }
    return sites;
  }

  private solid(tree: TreeSite, health: LandscapeHealthChunks): boolean {
    const land = sampleHealth(health, environmentCell(this.definition, tree.x, tree.z)) / 100;
    return (
      treeGrowth(land, tree.garden) >= SOLID_TREE_GROWTH &&
      treeHasRoom(tree, this.definition, this.blocked)
    );
  }

  /** Whether anything built, or the space it needs, touches a terrain tile. */
  private occupied(tile: number): boolean {
    if (this.deposits.has(tile)) return true;
    const { grid } = this.definition;
    const construction = this.construction();
    const scale = grid.metresPerCell / construction.grid.metresPerCell;
    const left = (tile % grid.columns) * scale,
      bottom = Math.floor(tile / grid.columns) * scale;
    for (let row = bottom; row < bottom + scale; row++)
      for (let column = left; column < left + scale; column++)
        if (construction.blocked({ column, row }) || construction.needsClearance({ column, row }))
          return true;
    return false;
  }
}
