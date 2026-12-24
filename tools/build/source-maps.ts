import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Moves every source map out of the deployable directory, so that nothing publishes one by
 * accident. The publishing job sends them to PostHog, which makes error reports readable.
 */
export async function detachSourceMaps(browser: string, target: string): Promise<number> {
  await fs.rm(target, { recursive: true, force: true });
  const maps = (await fs.readdir(browser, { recursive: true })).filter((name) =>
    name.endsWith('.map'),
  );
  for (const name of maps) {
    const destination = path.join(target, name);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.rename(path.join(browser, name), destination);
  }
  return maps.length;
}
