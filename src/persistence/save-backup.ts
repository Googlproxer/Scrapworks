import { requireInvariant as check } from '@contracts/simulation';
import type { SaveMetadata, SaveSnapshot } from '@contracts/save';
import { packData, unpackData } from '@core/packed-data';
import { MAX_SAVE_BYTES } from './save-codec';

/** Compressed or JSON file size. A million-entity world compresses to about 25 MB. */
export const MAX_BACKUP_BYTES = 96 * 1024 * 1024;

export interface SaveBackup {
  readonly filename: string;
  readonly data: Blob;
}

const filename = (save: SaveMetadata, extension: string): string => {
  const name = save.name.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 48) || 'run';
  return `scrapworks-${name}-${save.kind}-${save.savedAt.replace(/[:.]/g, '-')}.${extension}`;
};

/** One gzip file holding the packed save. Its checksum catches a damaged or incomplete copy. */
export async function createBackup(save: SaveSnapshot): Promise<SaveBackup> {
  const packed = new Blob([packData(save)]).stream().pipeThrough(new CompressionStream('gzip'));
  return {
    filename: filename(save, 'scrapworks'),
    data: new Blob([await new Response(packed).arrayBuffer()], {
      type: 'application/octet-stream',
    }),
  };
}

/** A revision from before the binary format leaves exactly as it was stored. */
export function originalBackup(metadata: SaveMetadata, stored: unknown): SaveBackup {
  return {
    filename: filename(metadata, 'json'),
    data: new Blob([JSON.stringify(stored)], { type: 'application/json' }),
  };
}

async function decompress(file: Blob): Promise<Uint8Array> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  for (;;) {
    let part;
    try {
      part = await reader.read();
    } catch {
      throw new Error('The backup file is damaged or incomplete.');
    }
    if (part.done) break;
    size += part.value.length;
    if (size > MAX_SAVE_BYTES) {
      await reader.cancel();
      throw new Error('Backup file is too large.');
    }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Read either backup format into an envelope for `decodeSave`, without trusting its contents. */
export async function readBackup(file: Blob): Promise<unknown> {
  check(file.size <= MAX_BACKUP_BYTES, 'Backup file is too large.');
  const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (first === 0x1f && second === 0x8b) {
    const bytes = await decompress(file);
    try {
      return unpackData(bytes);
    } catch {
      throw new Error('The backup file is not a Scrapworks save.');
    }
  }
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error('The backup is not a Scrapworks save or valid JSON.');
  }
}
