import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { attachedScripts, exportProject } from './export-project.ts';
import { exportQueue, watchAuthoring } from './watch.ts';
import { stopProcessTree } from './processes.ts';
import { errorMessage, postHogDefines } from '../shared.ts';
import { prepareUiKit } from '../art/prepare-ui-kit.ts';
import { BALANCE_ENDPOINT, startBalanceServer } from '../balance/server.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const controller = new AbortController();
let server: ChildProcess | undefined;
let stopWatching: (() => void) | undefined;
let balance: Awaited<ReturnType<typeof startBalanceServer>> | undefined;
let proxyDirectory: string | undefined;
let scripts = new Set<string>();
const queue = exportQueue(async (isCurrent) => {
  scripts = await attachedScripts(root);
  await exportProject(root, { signal: controller.signal, isCurrent });
});

const stop = () => {
  stopWatching?.();
  controller.abort();
  void stopProcessTree(server);
};

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await prepareUiKit(root);
  stopWatching = watchAuthoring(root, {
    changed: () => queue.request(),
    scripts: () => scripts,
    failed: (error) => {
      console.error(`Authoring watcher failed: ${error.message}`);
      stop();
    },
  });
  queue.request();
  if (!(await queue.flush()))
    throw new Error(
      'Initial export failed. Fix the reported authoring error before starting development.',
    );
  if (!controller.signal.aborted) {
    const require = createRequire(import.meta.url);
    const cli = path.join(path.dirname(require.resolve('@angular/cli/package.json')), 'bin/ng.js');
    const serveArguments = process.argv.slice(2);
    // Parcel reports atomic asset replacement as creation on Linux. Angular
    // then rebuilds without reloading an existing asset; polling detects it.
    if (
      process.platform === 'linux' &&
      !serveArguments.some((argument) => argument === '--poll' || argument.startsWith('--poll='))
    ) {
      serveArguments.push('--poll=500');
    }
    balance = await startBalanceServer(root);
    proxyDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'scrapworks-dev-'));
    const proxy = path.join(proxyDirectory, 'proxy.json');
    await fs.writeFile(proxy, JSON.stringify({ [BALANCE_ENDPOINT]: { target: balance.url } }));
    serveArguments.push('--proxy-config', proxy);
    // The dev server merges these into the build configuration's own `define`.
    for (const [name, value] of Object.entries(postHogDefines(root)))
      serveArguments.push('--define', `${name}=${value}`);
    server = spawn(process.execPath, [cli, 'serve', ...serveArguments], {
      cwd: root,
      stdio: 'inherit',
    });
    process.exitCode = await new Promise<number>((resolve, reject) => {
      server!.once('error', reject);
      server!.once('exit', (code) => resolve(controller.signal.aborted ? 0 : (code ?? 1)));
    });
  }
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(errorMessage(error));
    process.exitCode = 1;
  }
} finally {
  stop();
  await queue.close();
  await stopProcessTree(server);
  balance?.close();
  if (proxyDirectory) await fs.rm(proxyDirectory, { recursive: true, force: true });
}
