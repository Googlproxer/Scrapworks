import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

/** Bundle the page into tmp/render-bench. Run `yarn scenes:export` first. */
const root = path.resolve(import.meta.dirname, '../..');
const output = path.join(root, 'tmp/render-bench');
await fs.mkdir(path.join(output, 'shaderc'), { recursive: true });
await build({
  entryPoints: [path.join(import.meta.dirname, 'browser.ts')],
  outfile: path.join(output, 'bench.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2022',
  tsconfig: path.join(root, 'tsconfig.json'),
  logLevel: 'warning',
});
for (const file of ['index.html', 'run.mjs'])
  await fs.copyFile(path.join(import.meta.dirname, file), path.join(output, file));
await fs.cp(path.join(root, 'public/scene'), path.join(output, 'scene'), { recursive: true });
await fs.mkdir(path.join(output, 'assets/models'), { recursive: true });
await fs.copyFile(
  path.join(root, 'public/assets/models/protagonist-v3.glb'),
  path.join(output, 'assets/models/protagonist-v3.glb'),
);
