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

/**
 * Confidence (0..1) → binary mask for one box of the frame. The model's map is coarse, so it is
 * interpolated before the threshold: the edge falls between its cells instead of in steps.
 * `out` is the box's size; the confidence map covers the whole frame.
 */
export function confidenceToMask(
  confidence: Float32Array,
  srcWidth: number,
  srcHeight: number,
  threshold: number,
  out: Mask,
  frameWidth: number,
  frameHeight: number,
  box: PixelRect,
): void {
  const boxWidth = box.x1 - box.x0;
  const left = new Int32Array(boxWidth);
  const right = new Int32Array(boxWidth);
  const towardRight = new Float32Array(boxWidth);
  for (let i = 0; i < boxWidth; i++) {
    const sx = Math.min(srcWidth - 1, Math.max(0, ((box.x0 + i + 0.5) * srcWidth) / frameWidth - 0.5));
    left[i] = Math.floor(sx);
    right[i] = Math.min(srcWidth - 1, left[i]! + 1);
    towardRight[i] = sx - left[i]!;
  }
  for (let y = box.y0; y < box.y1; y++) {
    const sy = Math.min(srcHeight - 1, Math.max(0, ((y + 0.5) * srcHeight) / frameHeight - 0.5));
    const top = Math.floor(sy);
    const rowA = top * srcWidth;
    const rowB = Math.min(srcHeight - 1, top + 1) * srcWidth;
    const down = sy - top;
    const row = (y - box.y0) * boxWidth;
    for (let i = 0; i < boxWidth; i++) {
      const l = left[i]!;
      const r = right[i]!;
      const t = towardRight[i]!;
      const a = confidence[rowA + l]! + (confidence[rowA + r]! - confidence[rowA + l]!) * t;
      const b = confidence[rowB + l]! + (confidence[rowB + r]! - confidence[rowB + l]!) * t;
      out[row + i] = a + (b - a) * down > threshold ? 1 : 0;
    }
  }
}
