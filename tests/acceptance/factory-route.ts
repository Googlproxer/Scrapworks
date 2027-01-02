import { chooseFabricationRecipe, interactWithMachine } from './machine-interaction.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createJiti } from 'jiti';
import type { Page } from 'playwright';
import type { OpeningView } from '../../src/contracts/opening.ts';
import type { FactorySummary, MachineKind, PlaceableKind } from '../../src/contracts/factory.ts';
import type { QuarterTurn } from '../../src/contracts/world.ts';
import { checkTransportRoute } from './transport-route.ts';
import { checkRestorationRoute } from './restoration-route.ts';
import type { BuildingView, WorldPosition } from '../../src/contracts/world.ts';
import { saveThroughUi } from './manual-save.ts';
import type { Inspection } from '../../src/contracts/simulation.ts';
import type { WorldDefinition } from '../../src/contracts/world.ts';
import type { EngineStore } from '@babylonjs/core';
import type { BuildMetadata } from '../../tools/shared.ts';
import { constructionApproach, groundRectangle } from './construction-walk.ts';
import { cellCenter, centredDeposit, constructionGrid } from '../../src/core/world-grid.ts';

export interface FactoryRouteProbe {
  opening: OpeningView;
  tick: number;
  position: WorldPosition;
  moving: boolean;
  production: Record<string, number>;
  factory?: FactorySummary;
  buildings?: BuildingView[];
  details?: readonly Inspection[];
}

interface RoutePorts {
  restoration?: boolean;
  transport?: boolean;
  resumeFactory?: boolean;
  earlyLine?: 'wind' | 'solar';
  buildRoot?: string;
  mark?(name: string): Promise<void>;
  resumeTransport?: boolean;
  resumeRestoration?: boolean;
  restorationDirect?: boolean;
  prepared?: boolean;
  page: Page;
  root: string;
  output: string;
  read(): Promise<FactoryRouteProbe>;
  until(
    predicate: (p: FactoryRouteProbe) => boolean,
    label: string,
    timeout?: number,
    advanceMilliseconds?: number,
  ): Promise<FactoryRouteProbe>;
  craft(recipe: string, count: number): Promise<void>;
  research(name: string, id: string): Promise<void>;
}

/** Real built UI only, following the empty-handed opening. No grants, mutation APIs or injected saves. */
export async function checkFactoryRoute(ports: RoutePorts): Promise<void> {
  const { page, read, until, craft, research, root, output } = ports;
  const modules = createJiti(import.meta.url, {
    tsconfigPaths: path.join(root, 'tsconfig.json'),
    fsCache: false,
  });
  const catalogue = await modules.import<typeof import('../../src/content/opening.ts')>(
    '../../src/content/opening.ts',
  );
  const profile =
    catalogue.openingCatalogue((await read()).opening.contentVersion) ?? catalogue.LEGACY_OPENING;
  const { recipes, content, technologies } = profile;
  const construction = await modules.import<typeof import('../../src/simulation/construction.ts')>(
    '../../src/simulation/construction.ts',
  );
  const spatial = await modules.import<typeof import('../../src/content/machinery-spatial.ts')>(
    '../../src/content/machinery-spatial.ts',
  );
  const authoredCollision = await modules.import<
    typeof import('../../src/core/world-collision.ts')
  >('../../src/core/world-collision.ts');
  const { depositCollider } = await modules.import<
    typeof import('../../src/content/deposit-collision.ts')
  >('../../src/content/deposit-collision.ts');
  const terrain = await modules.import<typeof import('../../src/core/world-terrain.ts')>(
    '../../src/core/world-terrain.ts',
  );

  const amount = (p: FactoryRouteProbe, item: string) =>
    p.opening.bag.slots.reduce((n, s) => n + (s?.item === item ? s.quantity : 0), 0);

  const metadata = JSON.parse(
    await fs.readFile(
      path.join(ports.buildRoot ?? path.join(root, 'dist/scrapworks'), 'browser-stats.json'),
      'utf8',
    ),
  ) as BuildMetadata;
  const engineChunk = Object.entries(metadata.outputs).find(([, output]) =>
    Object.keys(output.inputs ?? {}).some((input) =>
      input.replaceAll('\\', '/').endsWith('/Engines/engineStore.js'),
    ),
  )?.[0];
  assert(engineChunk, 'Production EngineStore export for read-only camera projection');
  const authored = JSON.parse(
    await fs.readFile(
      path.join(
        ports.buildRoot ?? path.join(root, 'dist/scrapworks'),
        'browser/scene/worlds/game.json',
      ),
      'utf8',
    ),
  ) as WorldDefinition;
  const fixedObstacles = [
    ...authored.blockers.map((entity) => authoredCollision.entityCollider(authored.grid, entity)),
    ...authored.deposits.map((deposit) =>
      depositCollider(authored.grid, centredDeposit(authored.grid, deposit)),
    ),
  ].map(groundRectangle);

  const obstacles = async () => {
    const bodies = await page.evaluate(async (file) => {
      const module: Record<string, unknown> = await import(new URL(file, document.baseURI).href);
      const store = Object.values(module).find(
        (value): value is typeof EngineStore =>
          typeof value === 'function' && 'LastCreatedEngine' in value && 'Instances' in value,
      );
      return store!
        .LastCreatedEngine!.scenes.at(-1)!
        .meshes.filter((m) => m.name.startsWith('physics:'))
        .map((m) => {
          const b = m.getBoundingInfo().boundingBox;
          return {
            minX: b.minimumWorld.x / 100,
            maxX: b.maximumWorld.x / 100,
            minZ: b.minimumWorld.z / 100,
            maxZ: b.maximumWorld.z / 100,
          };
        });
    }, engineChunk);
    for (const body of authored.bodies ?? [])
      if (body.travel) {
        const s = body.collision,
          half =
            s.shape === 'box' ? { x: s.width / 2, z: s.depth / 2 } : { x: s.radius, z: s.radius };
        bodies.push({
          minX:
            body.position.x -
            half.x +
            (body.travel.axis === 'x' ? Math.min(0, body.travel.distance) : 0),
          maxX:
            body.position.x +
            half.x +
            (body.travel.axis === 'x' ? Math.max(0, body.travel.distance) : 0),
          minZ:
            body.position.z -
            half.z +
            (body.travel.axis === 'z' ? Math.min(0, body.travel.distance) : 0),
          maxZ:
            body.position.z +
            half.z +
            (body.travel.axis === 'z' ? Math.max(0, body.travel.distance) : 0),
        });
      }
    return bodies;
  };

  const pointAt = async (x: number, z: number, entityId?: string) => {
    let lastPick: { point: { x: number; y: number }; selected: number[] | undefined } | undefined;
    for (let attempt = 0; attempt < 12; attempt++) {
      const point = await page.evaluate(
        async ({ file, x, y, z, entityId, attempt }) => {
          const module: Record<string, unknown> = await import(
            new URL(file, document.baseURI).href
          );
          const store = Object.values(module).find(
            (value): value is typeof EngineStore =>
              typeof value === 'function' && 'LastCreatedEngine' in value && 'Instances' in value,
          );
          const engine = store!.LastCreatedEngine!,
            scene = engine.scenes.at(-1)!,
            camera = scene.activeCamera!;
          const entity = entityId ? scene.getMeshByName(`entity:${entityId}`) : null;
          const candidates = entity
            ? [entity, ...entity.getChildMeshes()]
                .map((mesh) => mesh.getBoundingInfo().boundingBox.centerWorld)
                .sort((a, b) => b.y - a.y)
            : [];
          const candidate = candidates[attempt % candidates.length];
          const m = scene.getTransformMatrix().m,
            worldX = candidate?.x ?? x * 100,
            worldY = candidate?.y ?? y * 100,
            worldZ = candidate?.z ?? z * 100,
            w = worldX * m[3] + worldY * m[7] + worldZ * m[11] + m[15],
            clipX = (worldX * m[0] + worldY * m[4] + worldZ * m[8] + m[12]) / w,
            clipY = (worldX * m[1] + worldY * m[5] + worldZ * m[9] + m[13]) / w,
            viewport = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()),
            canvas = engine.getRenderingCanvas()!.getBoundingClientRect();
          return {
            x:
              canvas.left +
              ((viewport.x + ((clipX + 1) * viewport.width) / 2) * canvas.width) /
                engine.getRenderWidth(),
            y:
              canvas.top +
              ((viewport.y + ((1 - clipY) * viewport.height) / 2) * canvas.height) /
                engine.getRenderHeight(),
          };
        },
        { file: engineChunk, x, y: terrain.terrainHeight(authored, x, z), z, entityId, attempt },
      );
      await page.mouse.move(point.x, point.y);
      await page.evaluate(() => window.testEvents.frames(2));
      const selected = await page.evaluate(async (file) => {
        const module: Record<string, unknown> = await import(new URL(file, document.baseURI).href);
        const store = Object.values(module).find(
          (value): value is typeof EngineStore =>
            typeof value === 'function' && 'LastCreatedEngine' in value && 'Instances' in value,
        );
        return store!
          .LastCreatedEngine!.scenes.at(-1)!
          .getMeshByName('cell-selection')
          ?.position.asArray();
      }, engineChunk);
      lastPick = { point, selected };
      if (
        selected &&
        Math.abs(selected[0] / 100 - x) < 0.01 &&
        Math.abs(selected[2] / 100 - z) < 0.01
      )
        return point;
    }
    throw new Error(`Cannot point at world footprint ${x},${z}: ${JSON.stringify(lastPick)}`);
  };

  const closeInspection = async () => {
    const inspectionClose = page.getByRole('button', {
      name: 'Close machine inspection',
      exact: true,
    });
    if (await inspectionClose.isVisible()) {
      await inspectionClose.click({ timeout: 2000 }).catch(async (error: unknown) => {
        if (await inspectionClose.isVisible()) throw error;
      });
    }
    await inspectionClose.waitFor({ state: 'hidden' });
  };

  const open = async (tab = 'Factory') => {
    await closeInspection();
    if (!(await page.locator('#field-kit').isVisible()))
      await page.getByRole('button', { name: /Open field kit/ }).click();
    await page.getByRole('tab', { name: tab, exact: true }).click();
  };

  const close = async () => {
    await closeInspection();
    if (await page.locator('#field-kit').isVisible()) {
      await page.getByRole('button', { name: 'Close', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.locator('#field-kit').waitFor({ state: 'hidden' });
    }
    await page.locator('canvas').focus();
  };

  const assign = async (item: PlaceableKind | 'power-connection', slot: number) => {
    await open('Inventory & Crafting');
    const inventory = page.getByRole('button', { name: 'Inventory', exact: true });
    if (await inventory.isVisible()) await inventory.click();
    const expand = page.getByRole('button', { name: 'Show toolbar', exact: true });
    if (await expand.isVisible()) await expand.click();
    await page.locator(`[data-bag-item="${item}"]`).first().click();
    await page.locator(`#field-kit [data-slot="${slot}"]`).click();
  };

  const walk = async (x: number, z: number) => {
    await close();
    for (let attempt = 0; attempt < 500; attempt++) {
      const p = await read(),
        dx = x - p.position.x,
        dz = z - p.position.z;
      if (Math.hypot(dx, dz) < 0.09) return;
      const key =
        Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'KeyD' : 'KeyA') : dz > 0 ? 'KeyW' : 'KeyS';
      await page.keyboard.down(key);
      try {
        await until(
          (next) =>
            Math.hypot(next.position.x - p.position.x, next.position.z - p.position.z) > 0.02,
          'factory walk step',
          15000,
          Math.hypot(dx, dz) < 0.6 ? 50 : 250,
        );
      } finally {
        await page.keyboard.up(key);
      }
      await until((next) => !next.moving, 'factory movement stopped', 15000);
    }
    throw Error(
      `Cannot reach factory waypoint ${x},${z}; ${JSON.stringify((await read()).position)}`,
    );
  };

  // Route diagrams use a fixed local frame around the starter valley.
  const site = (column: number, row: number) => ({
    column: column - 10 - authored.grid.origin.x,
    row: row - 10 - authored.grid.origin.z,
  });

  const planBuilding = (
    kind: PlaceableKind,
    column: number,
    row: number,
    rotation: QuarterTurn = 0,
  ) => construction.makeBuilding(authored, 'preview', kind, site(column, row), rotation);

  const approach = async (a: BuildingView, b = a, placing = false) => {
    await close();
    const view = await read();
    const rectangles = [
      ...(await obstacles()),
      ...fixedObstacles,
      ...(view.buildings ?? []).flatMap((building) =>
        spatial.buildingColliders(building).map(groundRectangle),
      ),
    ];
    // A preview's footprint must be clear at the destination. It is not an obstacle to walking out.
    const reservedFootprint = placing ? spatial.buildingColliders(a).map(groundRectangle) : [];
    const { origin, metresPerCell } = authored.grid;
    for (const tile of terrain.waterTiles(authored)) {
      const minX = origin.x + tile.column * metresPerCell;
      const minZ = origin.z + tile.row * metresPerCell;
      rectangles.push({ minX, maxX: minX + metresPerCell, minZ, maxZ: minZ + metresPerCell });
    }
    for (const point of constructionApproach(
      authored,
      view.position,
      rectangles,
      [a, b],
      construction.buildingDistance,
      reservedFootprint,
    ))
      await walk(point.x, point.z);
  };

  const approachCell = (column: number, row: number) =>
    approach(planBuilding('conveyor', column, row));

  await page.setViewportSize({ width: 1280, height: 900 });
  const equipment = [
    ['solar-panel', 1],
    ['wind-turbine', 1],
    ['recycler', 1],
    ['basic-fabricator', 1],
    ['medium-fabricator', 1],
    ['extractor', 1],
    ['laboratory', 2],
    ['power-connection', 8],
  ] as const;

  const ensure = async (item: string, needed: number): Promise<void> => {
    while (amount(await read(), item) < needed) {
      const recipe = recipes.find((r) => r.outputs.some((s) => s.item === item));
      assert(recipe, 'Obtainable recipe for ' + item);
      const missing = needed - amount(await read(), item);
      const count = [100, 25, 10, 5, 1].find(
        (n) => n <= missing && n <= content.items[item].stackLimit,
      )!;
      let stock = await read();
      while (!recipe.inputs.every((input) => amount(stock, input.item) >= input.quantity * count)) {
        for (const input of recipe.inputs) await ensure(input.item, input.quantity * count);
        stock = await read();
      }
      await craft(recipe.id, count);
    }
  };

  const unlock = async (id: string): Promise<void> => {
    if ((await read()).opening.ledgers[id]?.unlocked) return;
    const tech = technologies.find((entry) => entry.id === id)!;
    let stock = await read();
    while (!tech.costs.every(({ item, quantity }) => amount(stock, item) >= quantity)) {
      for (const { item, quantity } of tech.costs) await ensure(item, quantity);
      stock = await read();
    }
    await research(tech.name, id);
  };

  const gather = async (quantity: number) => {
    await walk(-1.2, 1);
    await page.keyboard.press('KeyG');
    await until((p) => amount(p, 'scrap') >= quantity, 'factory bootstrap scrap', 300000);
    await page.keyboard.press('KeyG');
    await close();
    await open('Inventory & Crafting');
  };

  const initial = await read();
  const needsBootstrap =
    !ports.prepared &&
    !ports.resumeTransport &&
    !equipment.every(([item, count]) => amount(initial, item) >= count);
  if (!ports.earlyLine) {
    if (needsBootstrap) {
      await gather(550);
      for (const id of [
        'electrical-engineering',
        'solar-power',
        'wind-power',
        'mixed-recycling',
        'basic-fabrication',
        'medium-fabrication',
        'extraction',
        'laboratory-research',
      ])
        await unlock(id);
      for (const [item, count] of equipment) {
        if (
          ports.restorationDirect &&
          !['solar-panel', 'wind-turbine', 'power-connection'].includes(item)
        )
          continue;
        await ensure(item, count);
        console.log(JSON.stringify({ factoryAssembled: item, count }));
      }
    }
    await open('Research');
    if ((await read()).opening.state.fieldEnabled)
      await page.locator('button.field-toggle[aria-pressed="true"]').click();
    await until(
      (p) => !p.opening.state.fieldEnabled,
      'field research disabled before factory work',
    );
    if (!ports.prepared && !ports.resumeTransport && !ports.restorationDirect) {
      const checkpoint = await saveThroughUi(page);
      await fs.writeFile(
        path.join(output, 'earned-factory-ready.json'),
        JSON.stringify(checkpoint),
      );
    }
  }
  // Reach is measured from the nearest occupied cell. The anchor can be farther away.
  await close();
  await page.keyboard.down('Minus');
  try {
    await page.evaluate(() => window.testEvents.frames(100));
  } finally {
    await page.keyboard.up('Minus');
  }
  const placements = [
    ['wind-turbine', 8, 8],
    ['extractor', 5, 9],
    ['recycler', 5, 16],
    ['basic-fabricator', 10, 16],
    ['medium-fabricator', 13, 17],
    ['laboratory', 9, 6],
    ['laboratory', 13, 4],
  ] as const;
  const placed: { id: string; kind: PlaceableKind; column: number; row: number }[] = [];
  if (ports.resumeTransport)
    for (const b of (await read()).buildings ?? [])
      if (b.buildingId !== 'test-building')
        placed.push({
          id: b.id,
          kind: b.buildingId,
          column: b.cell.column,
          row: b.cell.row,
        });
  let placementRotation = 0;

  const place = async (
    kind: PlaceableKind,
    column: number,
    row: number,
    rotation: QuarterTurn = 0,
  ) => {
    const proposed = planBuilding(kind, column, row, rotation);
    await approach(proposed, proposed, true);
    const before = (await read()).buildings?.length ?? 0;
    const slot =
      kind === 'conveyor'
        ? 6
        : kind === 'sorter'
          ? 5
          : Math.max(
              0,
              [
                'wind-turbine',
                'extractor',
                'recycler',
                'basic-fabricator',
                'medium-fabricator',
                'laboratory',
                'solar-panel',
              ].indexOf(kind),
            );
    await assign(kind, slot);
    await until(
      (p) => p.opening.state.toolbar?.slots[slot] === kind,
      'toolbar assignment committed',
    );
    await close();
    await page.keyboard.press(`Digit${slot + 1}`);
    await until((p) => p.opening.state.toolbar?.active === slot, 'active toolbar slot committed');
    await page.keyboard.press('KeyB');
    for (let turn = 0; turn < (rotation - placementRotation + 4) % 4; turn++) {
      await page.keyboard.press('KeyR');
      await page.evaluate(() => window.testEvents.frames(2));
    }
    placementRotation = rotation;
    const cursor = spatial.placementCursor(proposed);
    const cursorPosition = cellCenter(constructionGrid(authored.grid), cursor);
    const pointer = await pointAt(cursorPosition.x, cursorPosition.z);
    await page.getByText('Placement available', { exact: true }).waitFor();
    await page.mouse.click(pointer.x, pointer.y);
    const p = await until((p) => (p.buildings?.length ?? 0) === before + 1, `place ${kind}`);
    const b = p.buildings!.find(
      (b) => b.cell.column === proposed.cell.column && b.cell.row === proposed.cell.row,
    )!;
    assert.equal(b.buildingId, kind);
    const turn = p.factory?.transport?.segments.find((segment) => segment.id === b.id)?.turn;
    const exit = (b.rotation + (turn === 'right' ? 1 : turn === 'left' ? 3 : 0)) % 4;
    assert.equal(
      exit,
      rotation,
      'The placed exit or machine orientation follows the selected rotation',
    );
    await page.keyboard.press('KeyB');
    placed.push({ id: b.id, kind, column, row });
    console.log(JSON.stringify({ factoryPlaced: kind, column, row }));
  };

  if (!ports.earlyLine && !ports.resumeTransport && !ports.restorationDirect)
    for (const [kind, col, row] of placements) await place(kind, col, row);
  if (!ports.earlyLine && !ports.resumeTransport && !ports.restorationDirect) {
    await place('solar-panel', 2, 8);
  }

  const inspect = async (building: BuildingView) => {
    await approach(building);
    await interactWithMachine(page, engineChunk, building);
  };

  const select = async (kind: MachineKind, index = 0) => {
    const m = placed.filter((b) => b.kind === kind)[index];
    const building = (await read()).buildings!.find((b) => b.id === m.id)!;
    await inspect(building);
    await page.getByRole('button', { name: 'Disable machine', exact: true }).waitFor();
    return m;
  };

  const wire = async (from: string, toId: string) => {
    const buildings = (await read()).buildings!;
    const source =
      buildings.find((b) => b.id === from) ?? buildings.find((b) => b.buildingId === from)!;
    const target = buildings.find((b) => b.id === toId)!;
    await approach(source);
    await assign('power-connection', 7);
    await until(
      (p) => p.opening.state.toolbar?.slots[7] === 'power-connection',
      'connector toolbar assignment',
    );
    await close();
    await page.keyboard.press('Digit8');
    await until((p) => p.opening.state.toolbar?.active === 7, 'active connector slot');
    const count = (await read()).factory?.connections.length ?? 0;
    const stock = amount(await read(), 'power-connection');
    await page.keyboard.press('KeyB');
    const first = await pointAt(source.position.x, source.position.z, source.id);
    await page
      .getByText('Choose a machine to start a power connection.', { exact: true })
      .waitFor();
    await page.mouse.click(first.x, first.y);
    await page.getByText('Choose this machine again to cancel.', { exact: true }).waitFor();
    if (count === 0) {
      await page.mouse.click(first.x, first.y); // Same-cell cancellation never spends stock.
      await page
        .getByText('Choose a machine to start a power connection.', { exact: true })
        .waitFor();
      assert.equal(amount(await read(), 'power-connection'), stock);
      assert.equal((await read()).factory?.connections.length ?? 0, count);
      await page.mouse.click(first.x, first.y);
      await page.getByText('Choose this machine again to cancel.', { exact: true }).waitFor();
    }
    const second = await pointAt(target.position.x, target.position.z, target.id);
    await page
      .getByText('Choose a machine to connect; the first one again cancels.', { exact: true })
      .waitFor();
    assert.equal(amount(await read(), 'power-connection'), stock);
    if (count === 0)
      await page.screenshot({ path: path.join(output, 'connector-preview.png'), fullPage: true });
    await page.mouse.click(second.x, second.y);
    await until((p) => (p.factory?.connections.length ?? 0) === count + 1, 'power connection');
    assert.equal(amount(await read(), 'power-connection'), stock - 1);
    await page.keyboard.press('KeyB');
  };

  if (ports.earlyLine) {
    const revised = content.version !== 'modular-grid-1';
    const solar = ports.earlyLine === 'solar';
    const generator = solar ? 'solar-panel' : 'wind-turbine';
    const alreadyAssembled = amount(initial, generator) > 0 && amount(initial, 'extractor') > 0;
    const targetStock = alreadyAssembled ? (revised ? 125 : 75) : revised ? 180 : 270;
    if (amount(initial, 'scrap') < targetStock) await gather(targetStock);
    else await open('Inventory & Crafting');
    // Expose the timings of the actual milestones, including the work before each placement.
    for (const id of ['electrical-engineering', solar ? 'solar-power' : 'wind-power', 'extraction'])
      await unlock(id);
    for (const [item, count] of [
      [generator, 1],
      ['extractor', 1],
      ['power-connection', 2],
    ] as const)
      await ensure(item, count);
    await place(generator, 9, 8);
    await place('extractor', 7, 11, 2);
    const extractor = placed.find((entry) => entry.kind === 'extractor')!;
    if (solar)
      await until(
        (p) => {
          const phase = (p.tick * 0.05 + 60) % 240;
          return p.factory?.daylight === 0 && phase >= 125 && phase <= 140;
        },
        'start of solar night before powering extraction',
        240000,
      );
    await wire(generator, extractor.id);
    if (solar) {
      await until(
        (p) => p.factory?.opening?.extractor?.status === 'no-power',
        'night-time power shortage',
      );
      await page
        .getByRole('heading', { name: 'Check power to the extractor', exact: true })
        .waitFor();
      await ports.mark?.('solar shortage guidance');
    }
    await until(
      (p) => (revised ? !!p.factory?.opening?.extractedScrap : !!p.factory?.used),
      'first powered extraction',
    );
    await inspect((await read()).buildings!.find((building) => building.id === extractor.id)!);
    await page.getByRole('button', { name: 'Collect all output', exact: true }).click();
    await close();
    await ports.mark?.('first extracted scrap collected');

    await open('Research');
    await unlock('mixed-recycling');
    if (revised) await unlock('basic-logistics');
    await open('Inventory & Crafting');
    await ensure('recycler', 1);
    if (revised) {
      await ensure('conveyor', 2);
      await place('conveyor', 6, 8, 2);
    }
    await place('recycler', 7, revised ? 7 : 8, 2);
    const recycler = placed.find((entry) => entry.kind === 'recycler')!;
    await wire(generator, recycler.id);
    const connected = await until(
      (p) => (p.factory?.transport?.connections.length ?? 0) >= (revised ? 2 : 1),
      'automatic material edges',
    );
    assert(
      !connected.opening.ledgers['laboratory-research']?.unlocked,
      'Early line precedes laboratory research',
    );
    if (revised) {
      await until((p) => !!p.factory?.opening?.deliveredScrap, 'extractor delivered scrap');
      await ports.mark?.('extractor delivered scrap');
      await until(
        (p) => !!p.factory?.opening?.recycledDeliveredScrap,
        'recycler committed delivered scrap',
      );
    } else {
      const plates = connected.production['plate'] ?? 0;
      const wire = connected.production['wire'] ?? 0;
      await until(
        (p) => (p.production['plate'] ?? 0) > plates || (p.production['wire'] ?? 0) > wire,
        'legacy recycler output via direct link',
      );
    }
    await ports.mark?.('first recycler output');
    await inspect((await read()).buildings!.find((building) => building.id === recycler.id)!);
    await page.getByRole('button', { name: 'Collect all output', exact: false }).click();
    await open('Research');
    if (revised) {
      const checkpoint = await saveThroughUi(page);
      await fs.writeFile(path.join(output, 'earned-first-line.json'), JSON.stringify(checkpoint));
    }
    if (revised && !solar) {
      for (const id of [
        'basic-fabrication',
        'medium-fabrication',
        'laboratory-research',
        'sorting-logistics',
      ])
        await unlock(id);
      assert((await read()).opening.ledgers['sorting-logistics']?.unlocked);
      await ports.mark?.('sorting remains reachable');
    }
    return;
  }
  if (ports.restorationDirect) {
    await place('wind-turbine', 8, 8);
    await place('solar-panel', 2, 8);
    await wire('solar-panel', placed.find((b) => b.kind === 'wind-turbine')!.id);
  }
  if (ports.resumeRestoration || ports.restorationDirect) {
    await checkRestorationRoute({
      site,
      page,
      inspect,
      read,
      until,
      craft,
      research,
      open,
      close,
      walk,
      place,
      wire,
      recipes,
      content,
      approach,
      approachCell,
      output,
    });
    return;
  }
  // Connect the spare eighth edge at the solar source, then the star from the turbine.
  if (!ports.resumeTransport) {
    await wire('solar-panel', placed.find((b) => b.kind === 'recycler')!.id);
    for (const target of placed.filter((b) => b.kind !== 'wind-turbine'))
      await wire('wind-turbine', target.id);
  }

  const load = async (item: string, count: number) => {
    const before = amount(await read(), item);
    await page.getByLabel('Material', { exact: true }).selectOption(item);
    await page.getByLabel('Transfer quantity', { exact: true }).fill(String(count));
    await page.getByRole('button', { name: 'Load input from bag', exact: true }).click();
    await until((p) => amount(p, item) === before - count, 'local transfer processed');
  };

  if (!ports.resumeTransport) {
    await select('recycler');
    await load('scrap', 80);

    const refined = async (item: string, min: number) => {
      await page.getByLabel('Transfer quantity', { exact: true }).fill('1');
      while (amount(await read(), item) < min) {
        const collect = page.getByRole('button', {
          name: `Collect ${item === 'plate' ? 'Metal plate' : 'Recovered wire'} from output`,
          exact: true,
        });
        await until(
          (p) =>
            !!p.details?.some((d) =>
              d.entity.machine?.output.slots.some((s) => s?.item === item && s.quantity > 0),
            ),
          `recycler output ${item}`,
        );
        const before = amount(await read(), item);
        await collect.click();
        await until((p) => amount(p, item) === before + 1, 'collection committed to bag');
      }
    };

    // Refined machine output, rather than personal recovery, supplies the industrial demonstration.
    const oldPlate = amount(await read(), 'plate'),
      oldWire = amount(await read(), 'wire');
    await refined('plate', oldPlate + 12);
    await refined('wire', oldWire + 8);

    const configure = async (recipe: string) => {
      await chooseFabricationRecipe(page, recipe);
      await until(
        (p) => !!p.details?.some((d) => d.entity.machine?.recipe === recipe),
        'recipe committed',
      );
    };

    const collectFour = async (item: string, label: string) => {
      await page.getByLabel('Transfer quantity', { exact: true }).fill('1');
      const before = amount(await read(), item);
      while (amount(await read(), item) < before + 4) {
        const button = page.getByRole('button', {
          name: `Collect ${label} from output`,
          exact: true,
        });
        await until(
          (p) =>
            !!p.details?.some((d) =>
              d.entity.machine?.output.slots.some((s) => s?.item === item && s.quantity > 0),
            ),
          `fabricated output ${item}`,
        );
        const previous = amount(await read(), item);
        await button.click();
        await until((p) => amount(p, item) === previous + 1, 'fabricated output committed to bag');
      }
    };

    await select('basic-fabricator');
    await configure('mechanical-part');
    await load('plate', 8);
    await collectFour('mechanical-part', 'Mechanical part');
    await select('medium-fabricator');
    await configure('electrical-part');
    await load('plate', 4);
    await load('wire', 8);
    await collectFour('electrical-part', 'Electrical part');
    await page.getByRole('button', { name: 'Disable machine', exact: true }).click();
    const pauseTick = (await read()).tick;
    await until((p) => p.tick > pauseTick, 'medium stopped');
    await configure('basic-research-kit');
    await page.getByRole('button', { name: 'Enable machine', exact: true }).click();
    await load('mechanical-part', 4);
    await load('electrical-part', 4);
    await collectFour('research-kit', 'Basic research kit');
    for (const index of [0, 1]) {
      await select('laboratory', index);
      await load('research-kit', 2);
    }
    await open('Research');
    if (
      technologies.some(({ id }) => id === 'basic-logistics') &&
      !(await read()).opening.ledgers['basic-logistics']?.unlocked
    )
      await unlock('basic-logistics');
    await page.locator('[data-technology="sorting-logistics"]').click();
    const sorting = technologies.find(({ id }) => id === 'sorting-logistics')!;
    await page.getByRole('button', { name: 'Queue ' + sorting.name, exact: true }).click();
    await until(
      (p) => !!p.opening.ledgers['sorting-logistics']?.unlocked,
      'two powered supplied labs complete shared research',
    );
    assert.equal((await read()).opening.state.fieldEnabled, false);
    assert.equal((await read()).opening.ledgers['sorting-logistics'].consumed['research-kit'], 4);
    console.log(JSON.stringify({ factorySharedLabResearch: true, fieldDisabled: true }));
  }
  const transportProof = ports.transport
    ? await checkTransportRoute({
        site,
        page,
        inspect,
        read,
        until,
        craft,
        open,
        close,
        walk,
        place,
        wire,
        recipes,
        content,
        approach,
        approachCell,
        output,
        resumed: ports.resumeTransport,
      })
    : undefined;
  await open();
  await page.screenshot({ path: path.join(output, 'factory-desktop.png'), fullPage: true });
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  await close();
  await page.screenshot({ path: path.join(output, 'factory-world.png'), fullPage: true });
  await open();
  const saved = await saveThroughUi(page);
  assert(saved);
  assert.equal(saved.contentVersion, content.version);
  assert.equal(saved.world.entities.filter((e) => e.machine).length, transportProof ? 10 : 8);
  assert.equal(saved.world.resources.factory!.connections.length, transportProof ? 10 : 8);
  if (transportProof) {
    assert.equal(saved.world.entities.filter((e) => e.transport).length, transportProof.segments);
    assert(
      saved.world.resources.factory!.transport!.connections.some(
        (edge) => edge.id === transportProof.plateEdge,
      ),
    );
  }
  const savedToolbar = saved.world.entities.find((e) => e.opening)!.opening!.toolbar;
  assert(
    savedToolbar &&
      (ports.resumeTransport
        ? savedToolbar.slots.filter(Boolean).length >= 5
        : savedToolbar.slots.filter(Boolean).length === 8),
  );
  assert.equal(savedToolbar.slots[7], 'power-connection');
  const beforeReload = {
    runId: saved.runId,
    connections: saved.world.resources.factory!.connections,
    ids: saved.world.entities.filter((e) => e.machine).map((e) => e.id),
  };
  await page.reload();
  // Placement rotation is renderer-local and resets on host recreation.
  placementRotation = 0;
  await page.addScriptTag({ path: path.join(root, 'node_modules/axe-core/axe.min.js') });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await open();
  const restoredCounts = new Map<string, number>();
  for (const { building } of saved.world.entities)
    if (building)
      restoredCounts.set(building.buildingId, (restoredCounts.get(building.buildingId) ?? 0) + 1);
  const equipmentList = page.locator('[aria-labelledby="machine-counts-title"]');
  for (const [kind, count] of restoredCounts) {
    const recipe = recipes.find((candidate) => candidate.id === `assemble-${kind}`)!;
    await equipmentList.getByText(`${recipe.name}: ${count}`, { exact: true }).waitFor();
  }
  assert.equal(await equipmentList.getByRole('listitem').count(), restoredCounts.size);
  if (transportProof) {
    const view = await until(
      (p) => !!p.buildings?.some((b) => b.id === transportProof.sorter),
      'restored sorter',
    );
    await inspect(view.buildings!.find((b) => b.id === transportProof.sorter)!);
    await page.getByLabel('Left output filter', { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel('Left output filter', { exact: true }).inputValue(),
      'plate',
    );
  }
  assert.equal(page.workers().length, 1);
  await page.setViewportSize({ width: 390, height: 844 });
  if (transportProof)
    await page.getByLabel('Left output filter', { exact: true }).scrollIntoViewIfNeeded();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  await page.screenshot({ path: path.join(output, 'factory-mobile.png'), fullPage: true });
  await open();
  const loaded = await saveThroughUi(page);
  assert.equal(loaded.runId, beforeReload.runId);
  assert.deepEqual(loaded.world.resources.factory!.connections, beforeReload.connections);
  assert.deepEqual(
    loaded.world.entities.filter((e) => e.machine).map((e) => e.id),
    beforeReload.ids,
  );
  if (transportProof) {
    assert.deepEqual(
      loaded.world.entities.filter((entity) => entity.transport).map((entity) => entity.id),
      saved.world.entities.filter((entity) => entity.transport).map((entity) => entity.id),
    );
  }
  assert.deepEqual(loaded.world.entities.find((e) => e.opening)!.opening!.toolbar, savedToolbar);
  await close();
  assert.equal(
    await page.getByRole('toolbar', { name: 'Placeable toolbar' }).getByRole('button').count(),
    8,
  );
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: path.join(output, 'toolbar-mobile.png'), fullPage: true });
  await fs.writeFile(
    path.join(output, 'factory-results.json'),
    JSON.stringify(
      {
        passed: true,
        emptyHandedUi: !ports.prepared && !ports.resumeFactory && !ports.resumeTransport,
        resumedEarnedFactorySave: !!ports.resumeFactory,
        resumedEarnedM6Save: !!ports.resumeTransport,
        preparedFixture: !!ports.prepared,
        bootstrapScrapTarget: needsBootstrap ? 550 : null,
        machines: transportProof ? 10 : 8,
        connections: transportProof ? 10 : 8,
        transport: transportProof,
        sharedLabResearch: true,
        fieldDisabled: true,
        saveReload: true,
        toolbarPlaceables: true,
        connectorToolbar: true,
        connectorSameCellCancellation: true,
        connectorSpendsOnSecondClick: true,
        toolsExcludedFromToolbar: true,
        toolbarSaved: true,
        axeDesktop: [],
        axeMobile: [],
        runId: saved.runId,
        world: saved.world,
      },
      null,
      2,
    ),
  );
  if (ports.restoration)
    await checkRestorationRoute({
      site,
      page,
      inspect,
      read,
      until,
      craft,
      research,
      open,
      close,
      walk,
      place,
      wire,
      recipes,
      content,
      approach,
      approachCell,
      output,
    });
}
