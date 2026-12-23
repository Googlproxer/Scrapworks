import type { BuildingView, WorldDefinition, WorldView } from '../../src/contracts/world';
import type { BeltView, MaterialRoute, TransportSummary } from '../../src/contracts/transport';
import { makeBuilding } from '../../src/simulation/construction';
import { centredDeposit, constructionGrid, worldToCell } from '../../src/core/world-grid';
import { MACHINERY_SPATIAL } from '../../src/content/machinery-spatial';
import { transportTravelTicks } from '../../src/content/transport';

const STEP_SECONDS = 0.05;
/** One production line, repeated: a long belt with machines, sorters, storage and pipes beside it. */
const BESIDE: readonly BuildingView['buildingId'][] = [
  'extractor',
  'recycler',
  'pipe',
  'pipe',
  'basic-fabricator',
  'sorter',
  'solar-panel',
  'coal-smelter',
  'item-storage',
  'battery',
  'pipe',
  'pipe',
  'medium-fabricator',
  'sorter',
];

/**
 * `belts` conveyors only, or a mix of roughly two belts to one other building. Laid out as a square
 * around the spawn point; placement rules (deposits, water, reach) are deliberately ignored.
 */
export function factory(
  definition: WorldDefinition,
  count: number,
  mix: 'belts' | 'mixed',
): BuildingView[] {
  const centre = worldToCell(constructionGrid(definition.grid), definition.spawn)!;
  const buildings: BuildingView[] = [];
  // A mixed line is one belt row plus two rows for the machines beside it.
  const rowDepth = mix === 'belts' ? 1 : 4;
  const width = Math.ceil(Math.sqrt(count * (mix === 'belts' ? 1 : 2.7)));
  const lines = Math.ceil(width / rowDepth);
  let id = 0;

  const add = (kind: BuildingView['buildingId'], column: number, row: number) => {
    if (buildings.length < count)
      buildings.push(
        makeBuilding(
          definition,
          `building:${++id}`,
          kind,
          { column: centre.column - (width >> 1) + column, row: centre.row - (width >> 1) + row },
          kind === 'conveyor' ? 1 : 0,
        ),
      );
  };

  for (let line = 0, next = 0; buildings.length < count && line < lines * 3; line++) {
    const row = line * rowDepth;
    for (let column = 0; column < width; column++) add('conveyor', column, row);
    if (mix === 'belts') continue;
    for (let column = 0; column < width - 1;) {
      const kind = BESIDE[next++ % BESIDE.length]!;
      add(kind, column, row + 2);
      column += Math.max(1, MACHINERY_SPATIAL[kind].footprint.width) + 1;
    }
  }
  return buildings;
}

/** Completed views as the session cache hands them over: buildings are reused, belts change per tick. */
export class Feed {
  private tick = 0;
  private readonly routes: MaterialRoute[] = [];
  private readonly belts: BuildingView[];
  private readonly deposits: WorldView['deposits'];

  public constructor(
    private readonly definition: WorldDefinition,
    public readonly buildings: BuildingView[],
  ) {
    this.deposits = definition.deposits.map((d) =>
      centredDeposit(definition.grid, d),
    ) as unknown as WorldView['deposits'];
    this.belts = buildings.filter((b) => b.buildingId === 'conveyor');
    const at = new Map(this.belts.map((b) => [`${b.cell.column}:${b.cell.row}`, b]));
    for (const b of this.belts) {
      const to = at.get(`${b.cell.column + 1}:${b.cell.row}`);
      if (to)
        this.routes.push({
          id: `${b.id}>${to.id}`,
          from: b.id,
          output: 'front',
          to: to.id,
          input: 'back',
        });
    }
  }

  public next(): WorldView {
    const { definition, buildings } = this;
    const tick = ++this.tick;
    const travel = transportTravelTicks('straight', STEP_SECONDS);
    const segments: BeltView[] = this.belts.map((b, index) => ({
      id: b.id,
      turn: 'straight',
      filters: [null, null],
      status: 'moving',
      units:
        index % 2
          ? []
          : [
              {
                item: ['plate', 'wire', 'scrap'][index % 3]!,
                lane: 0,
                arrives: tick + travel - ((tick + index) % travel),
              },
            ],
    }));
    const transport: TransportSummary = { connections: this.routes, segments, jams: [] };
    return {
      publication: tick,
      worldGeneration: 1,
      changes: { full: tick === 1, upsertedIds: [], removedIds: [] },
      worldId: definition.id,
      tick,
      stepSeconds: STEP_SECONDS,
      nextEntityId: buildings.length + 1,
      player: { position: definition.spawn, moving: false, sprinting: false, facing: 0 },
      inventory: {},
      equipment: [],
      research: [],
      productionTotals: {},
      deposits: this.deposits,
      buildings,
      factory: {
        transport,
        connections: [],
        daylight: 1,
        wind: 1,
        available: 0,
        requested: 0,
        used: 0,
        curtailed: 0,
        environment: {
          columns: 0,
          health: [],
          sources: [],
          connections: [],
          weather: { kind: 'clear' },
          average: 50,
          landscapeHealth: { chunks: {} },
        } as never,
      },
    };
  }
}
