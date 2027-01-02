import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** A generated picture that holds several sprites in an even grid on a flat magenta background. */
interface SpriteSheet {
  file: string;
  columns: number;
  rows: number;
  /** Sprite IDs from left to right and top to bottom; null skips a cell that was not used. */
  cells: readonly (string | null)[];
}

const directory = path.resolve(import.meta.dirname, '../../art/ui/sprites/v1');
const { sheets } = JSON.parse(
  await fs.readFile(path.join(directory, 'generation.json'), 'utf8'),
) as { sheets: SpriteSheet[] };

/** Less magenta than this is part of the object, and less object than this is JPEG noise. */
const tolerance = 0.06;
/** A pixel at least this solid belongs to the silhouette, so stray specks do not widen it. */
const solid = 0.2 * 255;

/** Replace the magenta in RGBA pixels with transparency, including its share of soft edges. */
function removeMagenta(pixels: Buffer): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const magenta = Math.max(0, Math.min(red, blue) - green) / 255;
    if (magenta < tolerance) continue;
    const alpha = 1 - magenta;
    if (alpha < tolerance) {
      pixels.fill(0, i, i + 4);
      continue;
    }
    pixels[i] = Math.max(0, Math.round((red - magenta * 255) / alpha));
    pixels[i + 1] = Math.min(255, Math.round(green / alpha));
    pixels[i + 2] = Math.max(0, Math.round((blue - magenta * 255) / alpha));
    pixels[i + 3] = Math.round(alpha * 255);
  }
}

function silhouette(pixels: Buffer, width: number, height: number) {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < solid) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

for (const sheet of sheets) {
  const input = path.join(directory, sheet.file);
  const { width, height } = await sharp(input).metadata();
  if (sheet.cells.length !== sheet.columns * sheet.rows)
    throw new Error('Wrong number of cells: ' + sheet.file);
  for (const [index, id] of sheet.cells.entries()) {
    if (!id) continue;
    const column = index % sheet.columns;
    const row = Math.floor(index / sheet.columns);
    const left = Math.floor((column * width) / sheet.columns);
    const top = Math.floor((row * height) / sheet.rows);
    const cell = {
      left,
      top,
      width: Math.floor(((column + 1) * width) / sheet.columns) - left,
      height: Math.floor(((row + 1) * height) / sheet.rows) - top,
    };
    const pixels = await sharp(input).extract(cell).ensureAlpha().raw().toBuffer();
    removeMagenta(pixels);
    const bounds = silhouette(pixels, cell.width, cell.height);
    if (
      bounds.width <= 0 ||
      bounds.left === 0 ||
      bounds.top === 0 ||
      bounds.left + bounds.width === cell.width ||
      bounds.top + bounds.height === cell.height
    )
      throw new Error(`Empty cell or a sprite that leaves its cell: ${sheet.file}, ${id}`);
    const size = Math.ceil(Math.max(bounds.width, bounds.height) / 0.84);
    const padX = size - bounds.width;
    const padY = size - bounds.height;
    await sharp(pixels, { raw: { width: cell.width, height: cell.height, channels: 4 } })
      .extract(bounds)
      .extend({
        left: Math.floor(padX / 2),
        right: Math.ceil(padX / 2),
        top: Math.floor(padY / 2),
        bottom: Math.ceil(padY / 2),
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png({ compressionLevel: 9 })
      .toFile(path.join(directory, 'sources', id + '.png'));
    console.log(`${id}: ${bounds.width} x ${bounds.height} from ${sheet.file}`);
  }
}
