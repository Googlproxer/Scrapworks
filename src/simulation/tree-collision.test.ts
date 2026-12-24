import { savedCopy } from '../../tests/support/save-fixture.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import type { Garden } from '../contracts/environment';
import type { SimulationSnapshot } from '../contracts/simulation';
import type { WorldDefinition, WorldPosition } from '../contracts/world';
import { ENVIRONMENT_CHUNK_SAMPLES } from '../core/environment-grid';
import { treeSites, type TreeSite } from '../core/tree-sites';
import { constructionGrid, worldToCell } from '../core/world-grid';
import { rebuildPhysics } from '../../tools/testing/rebuild-physics';
import { Simulation } from './ecs-runtime';
import { preparePlayerSave } from './player-save';
import { PLAYER_RADIUS } from './world-rules';

const still = { x: 0, z: 0, sprint: false };
const north = { x: 0, z: 1, sprint: false };
const full = { ...still, drive: { throttle: 1, steer: 0 } };
const owned: Simulation[] = [];
afterEach(() => {
  for (const sim of owned.splice(0)) sim.dispose();
});

/** A level 128 m valley where the game scatters its own trees. */
function valley(trees?: WorldDefinition['trees']): WorldDefinition {
  return {
    version: 2,
    id: 'grown-trees',
    grid: { origin: { x: -64, z: -64 }, columns: 64, rows: 64, metresPerCell: 2 },
    landscape: { defaultElevation: 6, elevation: [], elevationSpacing: 2, water: [] },
    terrain: [],
    spawn: { x: 0, y: 6, z: -50 },
    deposits: [],
    blockers: [],
    ...(trees ? { trees } : {}),
  };
}

const chunks = ['0,0', '1,0', '0,1', '1,1'];
const sites = [-64, 0].flatMap((x) => [-64, 0].flatMap((z) => treeSites(valley(), x, z)));

/** One tree with a clear 2 m wide lane from 16 m south of it to 6 m north. */
const tree: TreeSite = sites.find(
  (site) =>
    site.z > -40 &&
    site.z < 50 &&
    Math.abs(site.x) < 55 &&
    sites.every(
      (other) =>
        other === site ||
        Math.abs(other.x - site.x) > 2 ||
        other.z < site.z - 16 ||
        other.z > site.z + 6,
    ),
)!;

const setHealth = (snapshot: SimulationSnapshot, health: number) => {
  const samples = Object.fromEntries(
    Array.from({ length: health ? ENVIRONMENT_CHUNK_SAMPLES : 0 }, (_, slot) => [slot, health]),
  );
  snapshot.resources.environment!.landscapeHealth = Object.fromEntries(
    chunks.map((chunk) => [chunk, { ...samples }]),
  );
};

interface Start {
  readonly player: Pick<WorldPosition, 'x' | 'z'>;
  readonly health: number;
  readonly buggy?: Pick<WorldPosition, 'x' | 'z'>;
  readonly gardens?: readonly Garden[];
}

function start(
  { player, health, buggy, gardens }: Start,
  trees?: WorldDefinition['trees'],
): Simulation {
  const fresh = new Simulation(valley());
  owned.push(fresh);
  const snapshot = fresh.capture();
  setHealth(snapshot, health);
  if (gardens) snapshot.resources.environment!.gardens = gardens;
  const entity = snapshot.entities.find((entry) => entry.kind === 'player')!;
  entity.transform!.position = { ...player, y: 6 };
  if (buggy)
    snapshot.entities.push({
      id: 'buggy',
      kind: 'vehicle',
      transform: {
        position: { ...buggy, y: 6.7 },
        facing: 0,
        moving: false,
        sprinting: false,
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      vehicle: {
        model: 'scrap-buggy',
        cargo: { slots: Array.from({ length: 8 }, () => null) },
        driven: false,
      },
    });
  rebuildPhysics(snapshot);
  const sim = new Simulation(valley(trees), { snapshot, developerFixture: true });
  owned.push(sim);
  return sim;
}

const run = (sim: Simulation, ticks: number, input: Parameters<Simulation['step']>[0] = still) => {
  for (let n = 0; n < ticks; n++) sim.step(input);
};

const garden: Garden = { id: 'garden:0', x: 0, z: 0, radius: 16 };

const southOfTree = { x: tree.x, z: tree.z - 2 };

/** Where 4 m of walking north, straight at the tree, leaves the player. */
function walk(sim: Simulation): WorldPosition {
  run(sim, 54, north);
  return sim.view.player.position;
}

describe('on foot', () => {
  test('a grown trunk stops the player at its bark, and barren land has nothing to hit', () => {
    const stopped = walk(start({ player: southOfTree, health: 100 }));
    const gap = tree.z - stopped.z;
    assert(gap > PLAYER_RADIUS && gap < PLAYER_RADIUS + 0.2, `gap ${gap}`);
    assert(walk(start({ player: southOfTree, health: 0 })).z > tree.z + 1);
  });

  test('a sapling can be walked over until it is half grown', () => {
    assert(walk(start({ player: southOfTree, health: 94 })).z > tree.z + 1);
    assert(walk(start({ player: southOfTree, health: 96 })).z < tree.z);
  });

  test('a save made inside a trunk loads, and the tree turns solid once the player leaves', () => {
    const sim = start({ player: { x: tree.x, z: tree.z }, health: 100 });
    run(sim, 20);
    assert(walk(sim).z > tree.z + 1);
    run(sim, 20);
    run(sim, 80, { x: 0, z: -1, sprint: false });
    assert(sim.view.player.position.z > tree.z);
  });

  test('a tree that only a garden grows is solid earlier, and is not there without the garden', () => {
    const grove = [-64, 0].flatMap((x) =>
      [-64, 0].flatMap((z) => treeSites(valley(), x, z, [garden])),
    );
    const planted = grove.find(
      (site) =>
        !sites.some(({ x, z }) => x === site.x && z === site.z) &&
        [...grove, ...sites].every(
          ({ x, z }) =>
            (x === site.x && z === site.z) ||
            Math.abs(x - site.x) > 1.2 ||
            Math.abs(z - site.z) > 4,
        ),
    )!;

    const passes = (health: number, gardens?: readonly Garden[]) => {
      const player = { x: planted.x, z: planted.z - 2 };
      return walk(start({ player, health, gardens })).z > planted.z;
    };

    assert(!passes(80, [garden]));
    assert(passes(70, [garden]));
    assert(passes(100));
  });

  test('building beside a tree clears its trunk along with the tree', () => {
    const sim = start({ player: southOfTree, health: 100 });
    const grid = constructionGrid(sim.definition.grid);
    const cell = worldToCell(grid, { x: tree.x + 1.5, y: 6, z: tree.z })!;
    const placed = sim.step(still, [
      { type: 'place', buildingId: 'test-building', cell, rotation: 0 },
    ]).commandResults[0];
    assert.deepEqual(placed, { accepted: true, reason: null });
    assert(walk(sim).z > tree.z + 1);
  });
});

describe('driving', () => {
  const drive = (offset: number, health = 100) => {
    const buggy = { x: tree.x + offset, z: tree.z - 13 };
    const sim = start({ player: { x: buggy.x - 1.6, z: buggy.z }, health, buggy });
    run(sim, 20);
    const entered = sim.step(still, [{ type: 'vehicle-enter', target: 'buggy' }]);
    assert.deepEqual(entered.commandResults[0], { accepted: true, reason: null });
    return sim;
  };

  const buggyOf = (sim: Simulation) => sim.view.vehicles![0];

  test('a buggy at speed is stopped by a trunk', () => {
    const sim = drive(0);
    let fastest = 0,
      highest = 0;
    for (let n = 0; n < 80; n++) {
      sim.step(full);
      fastest = Math.max(fastest, buggyOf(sim).speed);
      highest = Math.max(highest, buggyOf(sim).position.y);
    }
    assert(fastest > 6, `speed ${fastest}`);
    assert(buggyOf(sim).position.z < tree.z, 'the buggy stays on the near side');
    assert(highest < 7.5, `height ${highest}`);
    const open = drive(0, 0);
    run(open, 80, full);
    assert(buggyOf(open).position.z > tree.z + 5);
  });

  test('a trunk that only brushes a wheel does not turn or lift the buggy', () => {
    // Clear of the chassis, which is 1.5 m wide, but inside the line of the left wheels.
    const offset = 0.92;
    const sim = drive(offset);
    for (let n = 0; n < 60; n++) {
      sim.step(full);
      const { x, y } = buggyOf(sim).position;
      assert(Math.abs(x - tree.x - offset) < 0.1, `drifted to ${x - tree.x}`);
      assert(y < 7, `rose to ${y}`);
    }
    assert(buggyOf(sim).position.z > tree.z + 5);
  });
});

test('trunks follow the painted areas of the current map, whatever the save was made with', () => {
  const paint = (code: string) => ({ areas: { columns: 64, rows: 64, runs: `4096${code}` } });

  const meadow = start({ player: southOfTree, health: 100 }, paint('m'));
  assert(walk(meadow).z > tree.z + 1);
  const save = preparePlayerSave(savedCopy(meadow.capture()));
  save.entities.find((entry) => entry.kind === 'player')!.transform!.position = {
    ...southOfTree,
    y: 6,
  };
  rebuildPhysics(save);
  const repainted = new Simulation(valley(), { snapshot: save });
  owned.push(repainted);
  assert(walk(repainted).z < tree.z);
});
