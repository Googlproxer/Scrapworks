import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'vitest';
import { KIT_IMAGES } from './kit-images.ts';

const source = new URL('../../../', import.meta.url);

test('the preloaded kit images are exactly the ones the game shows', () => {
  const shown = readdirSync(source, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|html|scss)$/.test(file))
    .filter((file) => !/(\.(spec|test)|kit-images)\.ts$/.test(file))
    .flatMap((file) => [
      ...readFileSync(new URL(file.replaceAll('\\', '/'), source), 'utf8').matchAll(
        /assets\/ui\/kit\/v1\/[^'"`)\s]+?\.svg/g,
      ),
    ])
    .map(([url]) => new RegExp(`^${url.replaceAll('.', '\\.').replace(/\$\{\w+\}/, '.+')}$`));
  const prepared = readdirSync(new URL('../public/assets/ui/kit/v1', source)).map(
    (file) => `assets/ui/kit/v1/${file}`,
  );
  assert.deepEqual(
    [...KIT_IMAGES].sort(),
    prepared.filter((url) => shown.some((pattern) => pattern.test(url))).sort(),
  );
});
