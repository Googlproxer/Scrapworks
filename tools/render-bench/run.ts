// Copied next to the bundle so it can run on a machine without this checkout's build.
// node run.ts [--webgpu] [--quick] [--headless]
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Backend, Case, Result } from './browser';

const directory = import.meta.dirname;
const quick = process.argv.includes('--quick');
const headless = process.argv.includes('--headless');
const types: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};
const server = http.createServer((request, response) => {
  const name = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  const file = path.join(directory, name === '/' ? 'index.html' : name);
  if (!file.startsWith(directory + path.sep)) return void response.writeHead(404).end();
  fs.readFile(file, (error, data) => {
    if (error) return void response.writeHead(404).end();
    response.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
    response.end(data);
  });
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address() as AddressInfo;
const flags = [
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
];
// A machine without a graphics card draws both backends in software through Vulkan.
if (headless)
  flags.push(
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-angle=vulkan',
    '--ignore-gpu-blocklist',
    '--disable-vulkan-surface',
  );
const browser = await chromium.launch(
  headless
    ? { args: flags, executablePath: process.env['CHROMIUM'] }
    : { channel: 'chrome', headless: false, args: flags },
);

const backends: readonly Backend[] = process.argv.includes('--webgpu')
  ? ['webgl', 'webgpu', 'webgpu-fast']
  : ['webgl'];
const factories: readonly Omit<Case, 'backend'>[] = quick
  ? [{ buildings: 60, mix: 'mixed', frames: 3, width: 640, settle: 12 }]
  : [
      { buildings: 500, mix: 'mixed' },
      { buildings: 2000, mix: 'mixed' },
      { buildings: 2000, mix: 'belts' },
      { buildings: 10000, mix: 'mixed' },
    ];
const results: unknown[] = [];
for (const options of factories.flatMap((item) =>
  backends.map((backend): Case => ({ backend, ...item })),
)) {
  // A fresh page each time, so one case never inherits another's memory or compiled shaders.
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const messages: string[] = [];
  page.on(
    'console',
    (m) => ['error', 'warning'].includes(m.type()) && messages.push(m.text().slice(0, 300)),
  );
  const name = `${options.mix}-${options.buildings}-${options.backend}`;
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    const { image, ...numbers } = await Promise.race([
      page.evaluate((o) => {
        const globals = globalThis as unknown as {
          keepBenchScene: boolean;
          runRenderBench: (host: HTMLElement, options: Case) => Promise<Result>;
        };
        // Closing the page is far quicker than taking a large scene apart.
        globals.keepBenchScene = true;
        return globals.runRenderBench(document.getElementById('stage')!, o);
      }, options),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), 180_000).unref(),
      ),
    ]);
    fs.writeFileSync(
      path.join(directory, `shot-${name}.jpg`),
      Buffer.from(image.split(',')[1]!, 'base64'),
    );
    results.push({ ...numbers, messages: messages.filter((m) => !m.includes('ReadPixels')) });
    console.log(
      `${name}: frame ${numbers.frameMs.toFixed(2)} cpu ${numbers.cpuMs.toFixed(2)} ` +
        `tick ${numbers.cpuTickMs.toFixed(2)} gpu ${numbers.gpuMs?.toFixed(2)} ` +
        `draws ${numbers.drawCalls} errors ${numbers.errors.length} ${numbers.adapter}`,
    );
  } catch (error) {
    const failed = String(error).slice(0, 500);
    results.push({ ...options, failed, messages });
    console.log(`${name}: ${failed}`);
  }
  await page.close();
  fs.writeFileSync(
    path.join(directory, 'results.json'),
    JSON.stringify({ browser: browser.version(), cpu: os.cpus()[0]?.model, results }, null, 2),
  );
}
await browser.close();
server.close();
