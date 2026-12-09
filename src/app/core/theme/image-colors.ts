import { seedsFromPixels } from './dynamic-theme';

/** Longest side the photo is scaled down to before quantizing: plenty for colour extraction, fast on phones. */
const MAX_SIDE = 128;

/**
 * Seed colours of a photo, best first (`#rrggbb`), like Android's wallpaper colours: the image is drawn scaled down on
 * a canvas, then quantized and scored (`seedsFromPixels`). Resolves to `[]` when the photo is too grey; rejects when
 * the file is not a readable image.
 */
export async function colorsFromImage(file: Blob, count = 4): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D non disponibile');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 255) continue; // transparent areas of PNGs carry no colour
      pixels.push(((255 << 24) | (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >>> 0);
    }
    return pixels.length ? seedsFromPixels(pixels, count) : [];
  } finally {
    bitmap.close();
  }
}
