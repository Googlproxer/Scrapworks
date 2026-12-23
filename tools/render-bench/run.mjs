// Copied next to the bundle so it can run on a machine without this checkout's build.
// node run.mjs [--quick]
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const directory = import.meta.dirname;
const quick = process.argv.includes('--quick');
const headless = process.argv.includes('--headless');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};
const server = http.createServer((request, response) => {
  const name = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const file = path.join(directory, name === '/' ? 'index.html' : name);
  if (!file.startsWith(directory + path.sep)) return void response.writeHead(404).end();
  fs.readFile(file, (error, data) => {
    if (error) return void response.writeHead(404).end();
    response.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
    response.end(data);
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const flags = [
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
];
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
    ? { args: flags, executablePath: process.env.CHROMIUM }
    : { channel: 'chrome', headless: false, args: flags },
);

const backends = ['webgl', 'webgpu', 'webgpu-fast'];
const cases = quick
  ? backends.map((backend) => ({
      backend,
      buildings: 60,
      mix: 'mixed',
      batched: false,
      frames: 3,
      width: 640,
      settle: 12,
    }))
  : [
      [2000, 'mixed', false],
      [500, 'mixed', false],
      [2000, 'belts', false],
      [2000, 'mixed', true],
      [10000, 'mixed', true],
    ].flatMap(([buildings, mix, batched]) =>
      backends.map((backend) => ({ backend, buildings, mix, batched })),
    );
// Exactly what the game loads today, to show what leaving out the empty light container changes.
if (!quick)
  cases.push({
    backend: 'webgl',
    buildings: 2000,
    mix: 'mixed',
    batched: false,
    keepEmptyLights: true,
  });
const results = [];
for (const options of cases) {
  // A fresh page each time, so one case never inherits another's memory or compiled shaders.
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const messages = [];
  page.on(
    'console',
    (m) => ['error', 'warning'].includes(m.type()) && messages.push(m.text().slice(0, 300)),
  );
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const result = await Promise.race([
      page.evaluate((o) => {
        globalThis.keepBenchScene = true;
        return globalThis.runRenderBench(document.getElementById('stage'), o);
      }, options),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), 180_000)),
    ]);
    const { image, ...numbers } = result;
    fs.writeFileSync(
      path.join(
        directory,
        `shot-${options.mix}-${options.buildings}-${options.batched ? 'batched' : 'today'}-${options.backend}${options.keepEmptyLights ? '-lights' : ''}.jpg`,
      ),
      Buffer.from(image.split(',')[1], 'base64'),
    );
    results.push({
      ...numbers,
      messages: messages.filter((m) => !m.includes('ReadPixels')).slice(0, 3),
    });
  } catch (error) {
    results.push({
      ...options,
      failed: String(error).slice(0, 500),
      messages: messages.slice(0, 5),
    });
  }
  await page.close();
  const last = results.at(-1);
  console.log(
    `${options.backend.padEnd(12)} ${options.buildings} ${options.mix}${options.batched ? ' batched' : ''}: ` +
      (last.failed ??
        `frame ${last.frameMs.toFixed(2)} cpu ${last.cpuMs.toFixed(2)} tick ${last.cpuTickMs.toFixed(2)} gpu ${last.gpuMs?.toFixed(2)} draws ${last.drawCalls} ${last.adapter}`),
  );
  fs.writeFileSync(
    path.join(directory, 'results.json'),
    JSON.stringify({ browser: browser.version(), cpu: os.cpus()[0]?.model, results }, null, 2),
  );
}
await browser.close();
server.close();
