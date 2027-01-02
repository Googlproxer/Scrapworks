import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { hasCode } from '../shared.ts';

interface Group {
  source: string;
  target: string;
  extension: '.svg' | '.png';
  /** Shrink each picture to WebP; otherwise the game gets an exact copy. */
  convert: boolean;
}

interface Export {
  source: string;
  /** Checksum of a converted picture's source, which shows when it has to be converted again. */
  sourceSha256?: string;
  target: string;
  sha256: string;
  bytes: number;
}

const items = 'public/assets/ui/items';
const groups: readonly Group[] = [
  {
    source: 'art/ui/kit/v1/sources',
    target: 'public/assets/ui/kit/v1',
    extension: '.svg',
    convert: false,
  },
  { source: 'art/ui/sprites/v1/png/128', target: items, extension: '.png', convert: true },
  { source: 'art/ui/sprites/placeholders', target: items, extension: '.svg', convert: true },
];

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

async function readIfPresent(file: string): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  }
}

/** The same settings as the title logo. Loaded late, because most runs convert nothing. */
async function toWebp(data: Buffer): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  return sharp(data)
    .resize(128, 128)
    .webp({ quality: 90, alphaQuality: 100, effort: 6 })
    .toBuffer();
}

/** Reproduce the small runtime subset without shipping concept art or generated originals. */
export async function prepareUiKit(
  root = path.resolve(import.meta.dirname, '../..'),
): Promise<void> {
  const recordPath = path.join(root, 'art/ui/kit/v1/runtime.json');
  const previous = (await readIfPresent(recordPath))?.toString('utf8') ?? '{"exports":[]}';
  const recorded = new Map(
    (JSON.parse(previous) as { exports: Export[] }).exports.map((entry) => [entry.target, entry]),
  );
  const exports: Export[] = [];
  for (const group of groups) {
    await fs.mkdir(path.join(root, group.target), { recursive: true });
    const names = (await fs.readdir(path.join(root, group.source)))
      .filter((name) => name.endsWith(group.extension))
      .sort();
    for (const name of names) {
      const source = group.source + '/' + name;
      const target = group.target + '/' + (group.convert ? path.parse(name).name + '.webp' : name);
      if (exports.some((entry) => entry.target === target))
        throw new Error(`Two sources for ${target}. Remove the placeholder.`);
      const sourceBytes = await fs.readFile(path.join(root, source));
      // Existing checkouts and editors can still leave CRLF in the source SVGs.
      const sourceData =
        group.extension === '.svg'
          ? Buffer.from(sourceBytes.toString('utf8').replaceAll('\r\n', '\n'), 'utf8')
          : sourceBytes;
      const existing = await readIfPresent(path.join(root, target));
      const sourceSha256 = group.convert ? sha256(sourceData) : undefined;
      let data: Buffer = sourceData;
      if (group.convert) {
        // Another system or sharp version can encode different bytes, so an up-to-date picture stays.
        const record = recorded.get(target);
        data =
          existing && record?.sourceSha256 === sourceSha256 && record?.sha256 === sha256(existing)
            ? existing
            : await toWebp(sourceData);
      }
      if (!existing?.equals(data)) await fs.writeFile(path.join(root, target), data);
      exports.push({
        source,
        ...(sourceSha256 && { sourceSha256 }),
        target,
        sha256: sha256(data),
        bytes: data.length,
      });
    }
  }
  const record =
    JSON.stringify(
      {
        tool: 'tools/art/prepare-ui-kit.ts',
        preparation:
          'Exact copies of the kit SVGs, and square 128px transparent UI sprites converted to WebP at quality 90 with exact alpha. Original source artwork remains under art/.',
        exports,
      },
      null,
      2,
    ) + '\n';
  if (previous !== record) await fs.writeFile(recordPath, record);
  console.log(
    'UI kit prepared: ' +
      exports.length +
      ' assets, ' +
      exports.reduce((sum, asset) => sum + asset.bytes, 0) +
      ' bytes.',
  );
}

if (import.meta.main) await prepareUiKit();
