import assert from 'node:assert/strict';
import { test } from 'vitest';
import type {
  AuthoredWater,
  WorldDefinition,
  WorldEntityDefinition,
} from '../../src/contracts/world.ts';
import { chunkElevation, terrainSourceWorld } from './terrain-source.ts';
import { checkWaterInfrastructure } from './water-infrastructure.ts';

const columns = 14;
const rows = 8;

const lake = (id: string, column: number, length: number, depth = rows): AuthoredWater => ({
  id,
  elevation: 2,
  terrainShore: true,
  runs: Array.from({ length: depth }, (_, row) => ({ column, row, length })),
});
const shallow = lake('shallow-lake', 10, 4);
const steep = lake('steep-lake', 0, 2);

function world(
  water: readonly AuthoredWater[],
  blockers: readonly WorldEntityDefinition[] = [],
  depth = rows,
): WorldDefinition {
  const xProfile = [0, 0, 0, 5, 5, 2, 2, 2, 2, 2, 2, 1.72, 1.44, 1.16, 0.88];
  const elevation = chunkElevation(
    Array.from({ length: depth + 1 }, () => xProfile).flat(),
    columns,
    depth,
    2,
  );
  return {
    ...terrainSourceWorld({
      columns,
      rows: depth,
      landscape: { elevation, elevationSpacing: 2, defaultElevation: 2, water },
    }),
    blockers,
  };
}

const blocker = (
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
): WorldEntityDefinition => ({
  id,
  position: { x, y: 2, z },
  footprint: { width, depth },
  rotation: 0,
});

test('finds separate pump and return sites on an accessible lake and warns about an inaccessible one', async () => {
  const all = await checkWaterInfrastructure(world([shallow]));
  assert.equal(all.accessible.length, 1);
  assert.deepEqual(all.warnings, []);
  const mixed = await checkWaterInfrastructure(world([steep, shallow]));
  assert.deepEqual(
    mixed.accessible.map(({ id }) => id),
    [shallow.id],
  );
  assert.deepEqual(mixed.warnings, [
    'Water source steep-lake has no valid pump or return site on the shoreline.',
  ]);
  const [{ pump, return: outlet }] = mixed.accessible;
  assert.ok([...pump.reserved].every((cell) => !outlet.reserved.has(cell)));
});

test('fails when all sources are blocked or the same foundation is the only site for both machines', async () => {
  await assert.rejects(
    checkWaterInfrastructure(world([steep])),
    /No water source supports a pump and a return.*steep-lake/,
  );
  await assert.rejects(
    checkWaterInfrastructure(
      world(
        [shallow],
        [
          blocker('south', 1, 1, columns, 3),
          blocker('north', 1, 9, columns, 4),
          blocker('west', 1, 7, 9, 1),
          blocker('east', 21, 7, 4, 1),
        ],
      ),
    ),
    /shallow-lake has no separate sites/,
  );
});

test('requires a water source in a Game scene and permits dry terrain-only conversion', async () => {
  await assert.rejects(
    checkWaterInfrastructure(world([])),
    /no water sources for pumps and returns/,
  );
  assert.deepEqual(await checkWaterInfrastructure(world([]), false), {
    sourceCount: 0,
    accessible: [],
    warnings: [],
  });
});

test('warns on a large lake with only two sites and counts neither rotations nor overlapping footprints', async () => {
  const depth = 150;
  const lakeWithLimitedBank = lake('large-lake', 10, 4, depth);
  const blockers = [
    blocker('south', 1, 1, columns, 3),
    blocker('north', 1, 11, columns, depth - 5),
    blocker('west', 1, 7, 9, 2),
    blocker('east', 21, 7, 4, 2),
  ];
  const audit = await checkWaterInfrastructure(world([lakeWithLimitedBank], blockers, depth));
  assert.equal(audit.sourceCount, 1);
  assert.equal(audit.accessible.length, 1);
  assert.deepEqual(audit.warnings, [
    'Found 2 non-overlapping pump or return sites at large-lake (2,400 m²). The recommended minimum is 6.',
  ]);
  const small = await checkWaterInfrastructure(
    world([lake('small-lake', 10, 4, 143)], blockers, depth),
  );
  assert.equal(small.accessible.length, 1);
  assert.deepEqual(small.warnings, []);
});

test('a large lake with enough shoreline capacity passes without a capacity warning', async () => {
  const depth = 150;
  const audit = await checkWaterInfrastructure(
    world([steep, lake('large-lake', 10, 4, depth)], [], depth),
  );
  assert.equal(audit.sourceCount, 2);
  assert.deepEqual(
    audit.accessible.map(({ id }) => id),
    ['large-lake'],
  );
  assert.deepEqual(audit.warnings, [
    'Water source steep-lake has no valid pump or return site on the shoreline.',
  ]);
});
