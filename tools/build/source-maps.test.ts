import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { detachSourceMaps } from './source-maps.ts';

test('source maps leave the deployable directory and replace those of an earlier build', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scrapworks-maps-'));
  const browser = path.join(root, 'browser');
  const maps = path.join(root, 'source-maps');
  try {
    await fs.mkdir(path.join(browser, 'media'), { recursive: true });
    await fs.mkdir(maps);
    await fs.writeFile(path.join(maps, 'old.js.map'), '{}');
    for (const name of ['main.js', 'main.js.map', 'media/worker.js.map'])
      await fs.writeFile(path.join(browser, name), name);
    assert.equal(await detachSourceMaps(browser, maps), 2);
    assert.deepEqual((await fs.readdir(browser, { recursive: true })).sort(), ['main.js', 'media']);
    assert.deepEqual((await fs.readdir(maps, { recursive: true })).sort(), [
      'main.js.map',
      'media',
      path.join('media', 'worker.js.map'),
    ]);
  } finally {
    await fs.rm(root, { recursive: true });
  }
});
