import { sourceTable, type Alignment } from './alignment';
import type { Mask } from './maskOps';

/**
 * Live silhouette pixels that lie outside the target silhouette mapped by `align` — the
 * "why" layer (head up, elbow out). Writes `out` and returns the pixel count.
 */
export function excessOverTarget(live: Mask, target: Mask, width: number, height: number, align: Alignment, out: Mask): number {
  const cols = sourceTable(align.scale, align.dx, width);
  const rows = sourceTable(align.scale, align.dy, height);
  let count = 0;
  for (let y = 0; y < height; y++) {
    const ty = rows[y]!;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!live[i]) {
        out[i] = 0;
        continue;
      }
      const tx = cols[x]!;
      const inTarget = ty >= 0 && tx >= 0 && target[ty * width + tx] === 1;
      out[i] = inTarget ? 0 : 1;
      if (!inTarget) count++;
    }
  }
  return count;
}

/** Edge pixels of a mask (foreground with a 4-neighbor that is background or off-frame). */
export function maskOutline(mask: Mask, width: number, height: number, out: Mask): number {
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) {
        out[i] = 0;
        continue;
      }
      const edge =
        x === 0 || y === 0 || x === width - 1 || y === height - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width];
      out[i] = edge ? 1 : 0;
      if (edge) count++;
    }
  }
  return count;
}

/** The mask as seen in the live frame (moved and scaled by `align`), e.g. to follow the marker. */
export function warpMask(src: Mask, width: number, height: number, align: Alignment, out: Mask): void {
  const cols = sourceTable(align.scale, align.dx, width);
  const rows = sourceTable(align.scale, align.dy, height);
  for (let y = 0; y < height; y++) {
    const sy = rows[y]!;
    const row = y * width;
    if (sy < 0) {
      out.fill(0, row, row + width);
      continue;
    }
    const srcRow = sy * width;
    for (let x = 0; x < width; x++) {
      const sx = cols[x]!;
      out[row + x] = sx >= 0 && src[srcRow + sx] ? 1 : 0;
    }
  }
}
