import {
  OPENING_RETURN_ROUTE,
  OPENING_FEED_ROWS,
  OPENING_CONVEYOR_COUNT,
} from '../support/transport-layout.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import type { PlaceableKind } from '../../src/contracts/factory.ts';
import type { MaterialPort } from '../../src/contracts/transport.ts';
import type { BuildingView, QuarterTurn } from '../../src/contracts/world.ts';
import type { OpeningRecipe } from '../../src/content/opening.ts';
import type { FactoryRouteProbe } from './factory-route.ts';
import { saveThroughUi } from './manual-save.ts';
import { chooseFabricationRecipe } from './machine-interaction.ts';
import type { ContentDefinition } from '../../src/contracts/simulation.ts';

/** Sorter lanes run left, right, front. */
const RIGHT_LANE = 1;

interface TransportRoutePorts {
  site(column: number, row: number): BuildingView['cell'];
  content: ContentDefinition;
  approach(from: BuildingView, to?: BuildingView): Promise<void>;
  approachCell(column: number, row: number): Promise<void>;
  resumed?: boolean;
  page: Page;
  output: string;
  recipes: readonly OpeningRecipe[];
  read(): Promise<FactoryRouteProbe>;
  until(
    predicate: (p: FactoryRouteProbe) => boolean,
    label: string,
    timeout?: number,
  ): Promise<FactoryRouteProbe>;
  craft(recipe: string, count: number): Promise<void>;
  open(tab?: string): Promise<void>;
  inspect(building: BuildingView): Promise<void>;
  close(): Promise<void>;
  walk(x: number, z: number): Promise<void>;
  place(kind: PlaceableKind, column: number, row: number, rotation?: QuarterTurn): Promise<void>;
  wire(from: string, to: string): Promise<void>;
}

/** Local/manual earned UI continuation after M6; optional resume uses an earned save, never stock grants. */
export async function checkTransportRoute(
  p: TransportRoutePorts,
): Promise<{ sorter: string; plateTarget: string; plateEdge: string; segments: number }> {
  const { page, read, until, open, close, craft } = p;

  const amount = (v: FactoryRouteProbe, item: string) =>
    v.opening.bag.slots.reduce((n, s) => n + (s?.item === item ? s.quantity : 0), 0);

  const buildings = async () => (await read()).buildings ?? [];

  const approach = async (a: BuildingView['cell'], b = a) => {
    const placed = await buildings();
    const from = placed.find(
      (building) => building.cell.column === a.column && building.cell.row === a.row,
    );
    const to = placed.find(
      (building) => building.cell.column === b.column && building.cell.row === b.row,
    );
    assert(from && to, 'Approach targets must be placed buildings');
    await p.approach(from, to);
  };

  const select = async (b: BuildingView) => {
    await p.inspect(b);
    await until((v) => !!v.details?.some((d) => d.id === b.id), 'transport inspection');
  };

  const ensure = async (item: string, needed: number): Promise<void> => {
    while (amount(await read(), item) < needed) {
      const recipe = p.recipes.find((r) => r.outputs.some((s) => s.item === item));
      assert(recipe, `Obtainable recipe for ${item}`);
      const missing = needed - amount(await read(), item),
        count = [25, 10, 5, 1].find(
          (n) => n <= missing && (!recipe.id.startsWith('assemble-') || n <= 5),
        )!;
      let stock = await read();
      while (!recipe.inputs.every((s) => amount(stock, s.item) >= s.quantity * count)) {
        for (const s of recipe.inputs) await ensure(s.item, s.quantity * count);
        stock = await read();
      }
      await open('Inventory & Crafting');
      await craft(recipe.id, count);
    }
  };

  const checkpoint = async (name: string) => {
    await open();
    const save = await saveThroughUi(page);
    await fs.writeFile(path.join(p.output, name), JSON.stringify(save, null, 2));
  };

  await checkpoint('earned-factory-checkpoint.json');
  const required = [
    ['conveyor', OPENING_CONVEYOR_COUNT],
    ['sorter', 1],
    ['basic-fabricator', 1],
    ['medium-fabricator', 1],
    ['power-connection', 2],
    ['plate', 40],
  ] as const;
  const currentStock = await read();
  const missingValue = required.reduce(
    (n, [item, count]) =>
      n + Math.max(0, count - amount(currentStock, item)) * p.content.items[item].solidValue,
    0,
  );
  if (amount(currentStock, 'scrap') < missingValue) {
    await p.approachCell(8, 10);
    // Manual salvage uses centre distance, whereas factory commands use footprint reach.
    await p.walk(-1.2, 1);
    await page.keyboard.press('KeyG');
    await until((v) => !!v.opening.state.salvage, 'transport salvage started', 5000);
    await until(
      (v) => amount(v, 'scrap') >= missingValue + 16,
      'transport earned construction scrap',
      300000,
    );
    await page.keyboard.press('KeyG');
  }
  for (const [item, count] of required) {
    await ensure(item, count);
    console.log(JSON.stringify({ transportAssembled: item, count }));
  }
  await checkpoint('earned-transport-stock.json');

  const place = async (
    kind: PlaceableKind,
    column: number,
    row: number,
    rotation: QuarterTurn = 0,
  ) => {
    await p.place(kind, column, row, rotation);
    const target = p.site(column, row);
    return (await buildings()).find(
      (b) => b.cell.column === target.column && b.cell.row === target.row,
    )!;
  };

  const sorter = await place('sorter', 6, 18),
    basic = await place('basic-fabricator', 4, 18),
    medium = await place('medium-fabricator', 7, 17);
  await approach(basic.cell);
  await select(basic);
  await chooseFabricationRecipe(page, 'mechanical-part');
  await until(
    (v) =>
      !!v.details?.some((d) => d.id === basic.id && d.entity.machine?.recipe === 'mechanical-part'),
    'automatic plate recipe',
  );
  await approach(medium.cell);
  await select(medium);
  await chooseFabricationRecipe(page, 'electrical-part');
  await until(
    (v) =>
      !!v.details?.some(
        (d) => d.id === medium.id && d.entity.machine?.recipe === 'electrical-part',
      ),
    'automatic wire recipe',
  );
  await page.getByLabel('Material', { exact: true }).selectOption('plate');
  await page.getByLabel('Transfer quantity', { exact: true }).fill('40');
  const previous = amount(await read(), 'plate');
  await page.getByRole('button', { name: 'Load input from bag', exact: true }).click();
  await until((v) => amount(v, 'plate') === previous - 40, 'secondary fabrication input supplied');
  const wind = (await buildings()).find((b) => b.buildingId === 'wind-turbine')!;
  await approach(wind.cell);
  await p.wire('wind-turbine', basic.id);
  await p.wire('wind-turbine', medium.id);

  const awaitLink = async (
    a: BuildingView,
    b: BuildingView,
    output: MaterialPort = 'front',
    input: MaterialPort = 'back',
  ) => {
    await until(
      (v) =>
        !!v.factory?.transport?.connections.some(
          (c) => c.from === a.id && c.to === b.id && c.output === output && c.input === input,
        ),
      'automatic material edge published',
    );
  };

  await approach(sorter.cell);
  await select(sorter);
  await page.getByLabel('Left output filter', { exact: true }).selectOption('plate');
  await page.getByLabel('Right output filter', { exact: true }).selectOption('wire');
  await page.getByLabel('Front output filter', { exact: true }).selectOption('scrap');
  await page.getByRole('button', { name: 'Apply transport configuration', exact: true }).click();
  await until(
    (v) => v.factory?.transport?.segments.find((s) => s.id === sorter.id)?.filters[2] === 'scrap',
    'sorter configuration',
  );
  const recycler = (await buildings()).find((b) => b.buildingId === 'recycler')!,
    extractor = (await buildings()).find((b) => b.buildingId === 'extractor')!;
  let source = extractor;
  for (const row of OPENING_FEED_ROWS) {
    const belt = await place('conveyor', 6, row);
    await awaitLink(source, belt);
    source = belt;
  }
  await awaitLink(source, recycler);
  await awaitLink(recycler, sorter);
  await awaitLink(sorter, basic, 'left', 'right');
  await awaitLink(sorter, medium, 'right', 'left');
  const route = OPENING_RETURN_ROUTE;
  let last = sorter,
    lastOutput: MaterialPort = 'front';
  for (const [col, row, rotation, turn] of route) {
    const exit = ((rotation + (turn === 'right' ? 1 : turn === 'left' ? 3 : 0)) % 4) as QuarterTurn;
    const next = await place('conveyor', col, row, exit);
    await awaitLink(last, next, lastOutput);
    assert.equal(
      (await read()).factory?.transport?.segments.find((segment) => segment.id === next.id)?.turn,
      turn,
    );
    last = next;
    lastOutput = turn === 'straight' ? 'front' : turn;
  }
  await awaitLink(last, recycler, lastOutput, 'back-2');
  await until(
    (v) =>
      !!v.factory?.transport?.segments
        .find((belt) => belt.id === last.id)
        ?.units.some(({ item }) => item === 'scrap'),
    'returned scrap traversed full loop',
  );
  await approach(basic.cell);
  await select(basic);
  await until(
    (v) =>
      !!v.details?.some(
        (d) =>
          d.id === basic.id &&
          d.entity.machine?.output.slots.some((s) => s?.item === 'mechanical-part'),
      ),
    'sorted plates become useful fabrication',
  );
  await page.getByRole('button', { name: 'Disable machine', exact: true }).click();
  await until(
    (v) => !!v.details?.some((d) => d.id === basic.id && !d.entity.machine?.enabled),
    'pause collection target',
  );
  const history = (await read()).production['mechanical-part'],
    bagBefore = amount(await read(), 'mechanical-part');
  await page.getByRole('button', { name: 'Collect all output', exact: true }).click();
  await until((v) => amount(v, 'mechanical-part') > bagBefore, 'collect transported production');
  assert.equal((await read()).production['mechanical-part'], history);
  await page.getByRole('button', { name: 'Enable machine', exact: true }).click();
  await approach(sorter.cell);
  await select(sorter);
  const plateEdge = (await read()).factory!.transport!.connections.find(
    (c) => c.from === sorter.id && c.to === basic.id,
  )!;
  await until(
    (v) =>
      !!v.factory?.transport?.segments
        .find((belt) => belt.id === sorter.id)
        ?.units.some(({ item, lane }) => item === 'wire' && lane === RIGHT_LANE),
    'sorted wire flows through the automatic link',
    180000,
  );
  const proof = {
    sorter: sorter.id,
    plateTarget: basic.id,
    plateEdge: plateEdge.id,
    segments: OPENING_CONVEYOR_COUNT + 1,
  };
  await fs.writeFile(
    path.join(p.output, 'transport-proof.json'),
    JSON.stringify(
      {
        passed: true,
        emptyHandedUi: !p.resumed,
        resumedSavedFactory: !!p.resumed,
        powerFree: true,
        automaticPlateAndWireRoutes: true,
        returnedScrapFullLoop: true,
        noCollectionHistory: true,
        conveyors: OPENING_CONVEYOR_COUNT,
        sorters: 1,
        ...proof,
      },
      null,
      2,
    ),
  );
  await page
    .getByRole('heading', { name: 'Material transport', exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(p.output, 'transport-desktop.png'), fullPage: true });
  await close();
  await page.screenshot({ path: path.join(p.output, 'transport-world.png'), fullPage: true });
  await open();
  console.log(JSON.stringify({ transportRoute: true, ...proof }));
  return proof;
}
