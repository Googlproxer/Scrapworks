import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { saveThroughUi } from './manual-save.ts';

/** Built-production UI/IndexedDB acceptance. Fixture injection is owned by save-browser.ts. */
export async function checkResearchRoute(
  page: Page,
  output: string,
  root: string,
  contentVersion: string,
): Promise<void> {
  const openResearch = async () => {
    await page.getByRole('button', { name: /^Open field kit/ }).click();
    await page.getByRole('tab', { name: 'Research', exact: true }).click();
  };
  const save = () => saveThroughUi(page);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await openResearch();
  const current = page.locator('.research-queue [role="status"]');
  await current.filter({ hasText: 'Current: Improvised tools' }).waitFor();
  await page.locator('[data-technology="improvised-tools"]').click();
  const costs = page.locator('[aria-labelledby="technology-improvised-tools"] .research-costs');
  assert(await costs.isVisible());
  assert.match(await costs.innerText(), /2\/4/);
  assert.equal(await costs.locator('img[alt="Mixed scrap"]').count(), 1);
  assert.match(
    (await page.locator('.research-queue progress').first().getAttribute('max')) ?? '',
    /^6$/,
  );
  await page.locator('[data-technology="material-recovery"]').click();
  await page.getByRole('button', { name: 'Queue Material recovery', exact: true }).click();
  await page
    .locator(
      '[data-queue-tile="material-recovery"][title$="Planned 2 · waiting for prerequisites"]',
    )
    .waitFor();
  const planned = await save();
  assert.equal(planned.contentVersion, contentVersion);
  assert.deepEqual(
    planned.world.entities.find((entity) => entity.kind === 'player')!.opening!.researchQueue,
    ['improvised-tools', 'material-recovery'],
  );
  await page.reload();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await openResearch();
  await page.locator('[data-technology="improvised-tools"]').click();
  await page
    .getByRole('button', { name: 'Remove Improvised tools from queue', exact: true })
    .click();
  await page.getByRole('button', { name: 'Remove listed tasks', exact: true }).click();
  await current.filter({ hasText: 'No active research' }).waitFor();
  const removed = await save(),
    owner = removed.world.entities.find((entity) => entity.kind === 'player')!;
  assert.equal(removed.contentVersion, contentVersion);
  assert.equal(removed.runId, 'fixture-run');
  assert.deepEqual(owner.opening!.researchQueue, []);
  assert.deepEqual(removed.world.resources.research['improvised-tools'], {
    consumed: { scrap: 2 },
    work: 3.5,
    unlocked: false,
  });
  await page.reload();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await openResearch();
  await page.locator('[data-technology="improvised-tools"]').click();
  await page.getByRole('button', { name: 'Queue Improvised tools', exact: true }).click();
  await current.filter({ hasText: 'Current: Improvised tools' }).waitFor();
  const resumed = await save();
  assert.equal(resumed.world.resources.research['improvised-tools'].work, 3.5);
  await page.locator('button.field-toggle[aria-pressed="false"]').click();
  await page
    .locator('[aria-labelledby="technology-improvised-tools"]')
    .getByText('Complete', { exact: true })
    .waitFor({ timeout: 15000 });
  await page.locator('[data-technology="material-recovery"]').click();
  assert(
    await page.getByRole('button', { name: 'Queue Material recovery', exact: true }).isEnabled(),
  );
  await page.getByRole('button', { name: 'Queue Material recovery', exact: true }).click();
  await current.filter({ hasText: 'Current: Material recovery' }).waitFor();
  const finished = await save();
  assert.equal(finished.world.resources.research['improvised-tools'].work, 6);
  assert.equal(finished.world.resources.research['improvised-tools'].consumed['scrap'], 4);
  assert.equal(finished.world.resources.research['material-recovery']?.unlocked ?? false, false);
  assert.deepEqual(
    finished.world.entities.find((entity) => entity.kind === 'player')!.opening!.researchQueue,
    ['material-recovery'],
  );
  const bag = finished.world.entities.find((entity) => entity.kind === 'player')!.inventory!.slots;
  assert.equal(
    bag.reduce((sum, slot) => sum + (slot?.item === 'scrap' ? slot.quantity : 0), 0),
    0,
  );
  await page.locator('button.field-toggle[aria-pressed="true"]').click();
  await page.addScriptTag({ path: path.join(root, 'node_modules/axe-core/axe.min.js') });
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  await page.screenshot({ path: path.join(output, 'research-queue.png'), fullPage: true });
  for (const viewport of [
    { width: 2560, height: 1440 },
    { width: 3840, height: 2160 },
  ]) {
    await page.setViewportSize(viewport);
    const box = (await page.locator('#field-kit').boundingBox())!;
    assert(Math.abs(box.width - 0.94 * viewport.width) < 1, 'Field Kit uses 94% of wide viewports');
    assert(
      Math.abs(box.height - 0.9 * viewport.height) < 1,
      'Field Kit uses 90% of tall viewports',
    );
    assert(box.x >= 0 && box.x + box.width <= viewport.width);
    assert(box.y >= 0 && box.y + box.height <= viewport.height);
  }
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--field-kit-max-width', '960px');
    document.documentElement.style.setProperty('--field-kit-max-height', '640px');
  });
  const overridden = (await page.locator('#field-kit').boundingBox())!;
  assert(Math.abs(overridden.width - 960) < 1);
  assert(Math.abs(overridden.height - 640) < 1);
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--field-kit-max-width');
    document.documentElement.style.removeProperty('--field-kit-max-height');
  });
  await page.setViewportSize({ width: 2560, height: 1440 });
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  await page.screenshot({ path: path.join(output, 'research-large.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-technology="material-recovery"]').click();
  assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations), []);
  await page.screenshot({ path: path.join(output, 'research-mobile.png'), fullPage: true });
  assert.equal(page.workers().length, 1);
  await fs.writeFile(
    path.join(output, 'results.json'),
    JSON.stringify(
      {
        passed: true,
        loadedContent: removed.contentVersion,
        retainedWork: 3.5,
        completedWork: 6,
        queue: owner.opening!.researchQueue,
        runId: removed.runId,
        workers: page.workers().length,
      },
      null,
      2,
    ),
  );
  console.log(
    'Production shared research queue, retained progress, IndexedDB reload and desktop/mobile AXE passed.',
  );
}
