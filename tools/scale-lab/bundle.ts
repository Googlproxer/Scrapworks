import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

/** Bundle the Vite-hosted probes into plain Node files, for machines without this platform's Vite. */
const output = path.resolve(process.argv[2] ?? 'tmp/scale-lab');
for (const name of ['production', 'rendering']) {
  let source = fs.readFileSync(path.join(import.meta.dirname, `${name}.ts`), 'utf8');
  const start = source.indexOf('const modules = await createServer(');
  const loader = source.indexOf('\n', source.indexOf('const load ='));
  source = (source.slice(0, start) + source.slice(loader + 1))
    .replace("import { createServer } from 'vite';\n", '')
    .replace(/await load(?:<[^\n]*?>)?\('\/([^']+)'\)/g, "await import('../../$1')")
    .replace(/await load(?:<[^\n]*?>)?\('(@[^']+)'\)/g, "await import('$1')")
    .replace('await modules.close();\n', '');
  await build({
    stdin: { contents: source, loader: 'ts', resolveDir: import.meta.dirname },
    bundle: true, platform: 'node', format: 'esm', tsconfig: 'tsconfig.json',
    outfile: path.join(output, `${name}.mjs`), logLevel: 'error',
  });
}
