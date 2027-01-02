import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'vitest';
import { ITEM_SPRITES } from './item-sprites.ts';

test('the sprite list matches the prepared item sprites', () => {
  const prepared = readdirSync(new URL('../../../../public/assets/ui/items', import.meta.url))
    .filter((file) => file.endsWith('.webp'))
    .map((file) => file.slice(0, -'.webp'.length))
    .sort();
  assert.deepEqual([...ITEM_SPRITES].sort(), prepared);
});
