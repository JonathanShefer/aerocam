import type { PixelRect } from './roi';

/** Masks are Uint8Array with 1 = foreground, 0 = background, row-major. */
export type Mask = Uint8Array;

export function countForeground(mask: Mask): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i]!;
  return n;
}

export function unionInto(a: Mask, b: Mask, out: Mask): void {
  for (let i = 0; i < out.length; i++) out[i] = a[i]! | b[i]!;
}

export function clearOutsideRect(mask: Mask, width: number, height: number, rect: PixelRect): void {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    if (y < rect.y0 || y >= rect.y1) {
      mask.fill(0, row, row + width);
      continue;
    }
    mask.fill(0, row, row + rect.x0);
    mask.fill(0, row + rect.x1, row + width);
  }
}

/** Confidence (0..1) → binary mask, resampling nearest-neighbour if sizes differ. */
export function confidenceToMask(
  confidence: Float32Array,
  srcWidth: number,
  srcHeight: number,
  threshold: number,
  out: Mask,
  dstWidth: number,
  dstHeight: number,
): void {
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    for (let i = 0; i < out.length; i++) out[i] = confidence[i]! > threshold ? 1 : 0;
    return;
  }
  for (let y = 0; y < dstHeight; y++) {
    const sy = Math.min(srcHeight - 1, Math.floor(((y + 0.5) * srcHeight) / dstHeight));
    for (let x = 0; x < dstWidth; x++) {
      const sx = Math.min(srcWidth - 1, Math.floor(((x + 0.5) * srcWidth) / dstWidth));
      out[y * dstWidth + x] = confidence[sy * srcWidth + sx]! > threshold ? 1 : 0;
    }
  }
}
