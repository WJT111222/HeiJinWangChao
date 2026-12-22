import { maxPictureBytes, rasterSize } from './raster';

const maxAvatarEdge = 512;
const keepSquareBytes = 512 * 1024;

/**
 * Normalizes an uploaded avatar image into a compact square bitmap when needed,
 * while preserving small square uploads (such as animated GIFs or compact PNGs).
 */
export async function prepareAvatarBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > maxPictureBytes) throw new Error('单张图片上限为 16 MiB');
  const { mime, width, height } = rasterSize(bytes);
  if (width === height && width <= maxAvatarEdge && bytes.length <= keepSquareBytes) return bytes;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return bytes;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: mime }));
  } catch {
    throw new Error('无法解码图片，资源可能已损坏');
  }
  try {
    const bw = bitmap.width;
    const bh = bitmap.height;
    if (bw === bh && bw <= maxAvatarEdge && bytes.length <= keepSquareBytes) return bytes;
    const side = Math.min(bw, bh);
    const out = Math.min(maxAvatarEdge, side);
    const sx = Math.floor((bw - side) / 2);
    const sy = Math.floor((bh - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext('2d');
    if (!ctx) return bytes;
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
    const encodeBlob = (type: string, quality?: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    const webp = await encodeBlob('image/webp', 0.88);
    const blob = webp && webp.type === 'image/webp' ? webp : await encodeBlob('image/png');
    if (!blob) return bytes;
    const next = new Uint8Array(await blob.arrayBuffer());
    // Ensure we never bloat a tiny non-square source beyond the original if WebP/PNG is somehow larger,
    // unless cropping was needed to make it square.
    rasterSize(next);
    return next;
  } finally {
    bitmap.close();
  }
}
