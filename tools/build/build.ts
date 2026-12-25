import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { compressBuild, printCompression } from './compress.ts';
import { hasCode, readJson } from '../shared.ts';
import { analyticsDefines, buildConfiguration } from './analytics.ts';
import { publishedVersion, versionDefines } from './published-version.ts';
import { detachSourceMaps } from './source-maps.ts';
import { prepareUiKit } from '../art/prepare-ui-kit.ts';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
const cli = path.join(path.dirname(require.resolve('@angular/cli/package.json')), 'bin/ng.js');
const args = process.argv.slice(2);
const help = args.includes('--help') || args.includes('-h');
if (!help) await prepareUiKit(root);
const defineArgs = help ? [] : await defineArguments();
const commands = [
  ...(help ? [] : [[path.join(root, 'tools/scenes/export.ts')]]),
  [cli, 'build', ...args, ...defineArgs],
];

for (const command of commands) {
  const result = spawnSync(process.execPath, command, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}

if (!help && !process.exitCode) {
  let output = 'dist/scrapworks';
  for (let index = 0; index < args.length; ++index) {
    if (args[index] === '--output-path') output = args[index + 1];
    else if (args[index].startsWith('--output-path='))
      output = args[index].slice('--output-path='.length);
  }
  // Angular emits dependency notices beside browser/, outside the static deployment root.
  // Keep them reachable from asset credits and included in portable browser packages.
  try {
    await fs.copyFile(
      path.resolve(root, output, '3rdpartylicenses.txt'),
      path.resolve(root, output, 'browser/3rdpartylicenses.txt'),
    );
  } catch (error) {
    // Development builds can disable Angular's extractLicenses option.
    if (!hasCode(error, 'ENOENT')) throw error;
  }
  await fs.copyFile(path.join(root, 'LICENSE'), path.resolve(root, output, 'browser/LICENSE.txt'));
  // Development builds serve their maps beside the scripts instead, and never look for updates.
  if (buildConfiguration(args) === 'production') {
    await detachSourceMaps(
      path.resolve(root, output, 'browser'),
      path.resolve(root, output, 'source-maps'),
    );
    await fs.writeFile(
      path.resolve(root, output, 'browser/version.json'),
      JSON.stringify(await publishedVersion(root, process.env)),
    );
  }
  console.log(`Compressing build output in ${path.resolve(root, output, 'browser')}...`);
  printCompression(await compressBuild(path.resolve(root, output, 'browser')));
}

// `ng build --define` replaces the configured `define` map, so repeat that map with the additions.
async function defineArguments(): Promise<string[]> {
  const configuration = buildConfiguration(args);
  const added = {
    ...versionDefines(configuration, process.env),
    ...analyticsDefines(configuration, process.env),
  };
  if (!Object.keys(added).length) return [];

  type Options = { define?: Record<string, string> };
  const workspace = await readJson<{
    projects: { scrapworks: { architect: { build: { options: Options } } } };
  }>(path.join(root, 'angular.json'));
  const define = workspace.projects.scrapworks.architect.build.options.define;
  return Object.entries({ ...define, ...added }).flatMap(([name, value]) => [
    '--define',
    `${name}=${value}`,
  ]);
}
