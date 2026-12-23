import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { format, resolveConfig } from 'prettier';
import { readTuning, type BalanceTuning } from '../../src/content/balance.ts';
import { errorMessage } from '../shared.ts';

/** The balancing tool in the browser reaches this server through the development server. */
export const BALANCE_ENDPOINT = '/dev-api/balance';

const TUNING_FILE = 'src/content/balance-tuning.ts';
const LARGEST_BODY = 256 * 1024;

export async function tuningSource(tuning: BalanceTuning, filename: string): Promise<string> {
  return format(
    `import type { BalanceTuning } from './balance';

/**
 * Balance changes on top of the catalogues' starting numbers. The balancing tool at /dev/balance
 * writes this file, so change the numbers there.
 */
export const BALANCE_TUNING: BalanceTuning = ${JSON.stringify(tuning)};
`,
    { ...(await resolveConfig(filename)), filepath: filename },
  );
}

async function body(request: http.IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > LARGEST_BODY) throw new Error('The balance is too large.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Only this project's own pages may write. Another site open in the browser may not. */
function fromOwnPage({ headers }: http.IncomingMessage): boolean {
  if (!headers.origin || headers['content-type'] !== 'application/json') return false;
  try {
    return new URL(headers.origin).host === headers.host;
  } catch {
    return false;
  }
}

/**
 * Lets the balancing tool save into the project while `yarn dev` runs. It listens on this computer
 * only, writes one file, and writes nothing but checked numbers.
 */
export async function startBalanceServer(root: string) {
  const filename = path.join(root, TUNING_FILE);
  const server = http.createServer((request, response) => {
    const answer = (status: number, message: string) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message }));
    };

    if (request.url !== BALANCE_ENDPOINT) return answer(404, 'Nothing here.');
    if (request.method === 'GET') return answer(200, 'Ready to save.');
    if (request.method !== 'PUT') return answer(405, 'Only saving is supported.');
    if (!fromOwnPage(request)) return answer(403, 'Only the balancing tool can save.');
    void (async () => {
      try {
        const tuning = readTuning(JSON.parse(await body(request)));
        await fs.writeFile(filename, await tuningSource(tuning, filename));
        answer(200, `Saved to ${TUNING_FILE}.`);
      } catch (error) {
        answer(400, errorMessage(error));
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
