import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'vitest';
import { BALANCE_ENDPOINT, startBalanceServer } from './server.ts';

let root: string;
let server: Awaited<ReturnType<typeof startBalanceServer>>;
let file: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'balance-'));
  file = path.join(root, 'src/content/balance-tuning.ts');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, 'before');
  server = await startBalanceServer(root);
});

afterEach(async () => {
  server.close();
  await fs.rm(root, { recursive: true });
});

function send(value: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; message: string }>((resolve, reject) => {
    const request = http.request(
      server.url + BALANCE_ENDPOINT,
      {
        method: 'PUT',
        headers: {
          host: 'localhost:4200',
          origin: 'http://localhost:4200',
          'content-type': 'application/json',
          ...headers,
        },
      },
      (response) => {
        let text = '';
        response.on('data', (part) => (text += String(part)));
        response.on('end', () =>
          resolve({
            status: response.statusCode!,
            message: (JSON.parse(text) as { message: string }).message,
          }),
        );
      },
    );
    request.on('error', reject);
    request.end(JSON.stringify(value));
  });
}

test('saving writes the numbers as a module the game can load', async () => {
  const tuning = {
    numbers: { recyclerSeconds: 6 },
    recipes: { 'mechanical-part': { seconds: 5, inputs: [{ item: 'plate', quantity: 2 }] } },
  };
  assert.equal((await send(tuning)).status, 200);
  const source = await fs.readFile(file, 'utf8');
  assert.match(source, /export const BALANCE_TUNING: BalanceTuning = \{/);
  const saved = (await import(file)) as { BALANCE_TUNING: unknown };
  assert.deepEqual(saved.BALANCE_TUNING, tuning);
});

test('nothing is written for bad numbers or for other sites', async () => {
  const good = { numbers: { recyclerSeconds: 6 } };
  const cases: [unknown, Record<string, string>, number, RegExp][] = [
    [good, { origin: 'https://example.com' }, 403, /Only the balancing tool/],
    [good, { 'content-type': 'text/plain' }, 403, /Only the balancing tool/],
    [{ numbers: { recyclerSeconds: 0 } }, {}, 400, /above zero/],
    [{ numbers: { recyclerInput: 1.5 } }, {}, 400, /whole number/],
    [{ surprise: {} }, {}, 400, /unknown entry/],
    [{ recipes: { 'a"];evil()': {} } }, {}, 400, /unknown entry/],
    [{ recyclerOutcomes: [[{ item: 'plate', quantity: 1 }]] }, {}, 400, /5 results/],
  ];
  for (const [value, headers, status, message] of cases) {
    const answer = await send(value, headers);
    assert.equal(answer.status, status);
    assert.match(answer.message, message);
  }
  assert.equal(await fs.readFile(file, 'utf8'), 'before');
});
