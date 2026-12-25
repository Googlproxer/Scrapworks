import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import type { PublishedVersion } from '../../src/contracts/published-version.ts';
import type { WorldDefinition } from '../../src/contracts/world.ts';

type BuildEnvironment = Readonly<Record<string, string | undefined>>;

const commit = (environment: BuildEnvironment) => environment['GITHUB_SHA']?.slice(0, 7);

/** Tells a production build its own version, which it compares with the published one. */
export function versionDefines(
  configuration: string,
  environment: BuildEnvironment,
): Record<string, string> {
  const version = commit(environment);
  return configuration === 'production' && version
    ? { NG_APP_BUILD_VERSION: JSON.stringify(version) }
    : {};
}

/** Contents of `version.json`, read by pages that are still running an earlier version. */
export async function publishedVersion(
  root: string,
  environment: BuildEnvironment,
): Promise<PublishedVersion> {
  const definition: WorldDefinition = JSON.parse(
    await fs.readFile(path.join(root, 'public/scene/worlds/game.json'), 'utf8'),
  );
  // The game's own modules use path aliases that Node cannot resolve.
  const modules = await createServer({
    root,
    configFile: false,
    resolve: { tsconfigPaths: true },
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'error',
  });
  try {
    const { authoredMapKey } = (await modules.ssrLoadModule(
      '/src/core/authored-map.ts',
    )) as typeof import('../../src/core/authored-map.ts');
    const { OPENING_CATALOGUES } = (await modules.ssrLoadModule(
      '/src/content/opening.ts',
    )) as typeof import('../../src/content/opening.ts');
    const { SAVE_SCHEMA, OBJECT_SAVE_SCHEMA } = (await modules.ssrLoadModule(
      '/src/contracts/save.ts',
    )) as typeof import('../../src/contracts/save.ts');
    const { RAPIER_VERSION } = (await modules.ssrLoadModule(
      '/src/contracts/physics.ts',
    )) as typeof import('../../src/contracts/physics.ts');
    return {
      version: commit(environment) ?? 'local',
      saves: {
        schemas: [OBJECT_SAVE_SCHEMA, SAVE_SCHEMA],
        contentVersions: OPENING_CATALOGUES.map(({ content }) => content.version),
        physicsVersion: RAPIER_VERSION,
        mapKey: authoredMapKey(definition),
      },
    };
  } finally {
    await modules.close();
  }
}
