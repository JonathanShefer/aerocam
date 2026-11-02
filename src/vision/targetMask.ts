import type { Mask } from './maskOps';

/**
 * Live silhouette pixels that lie outside the target silhouette shifted by (dx, dy) — the
 * "why" layer (head up, elbow out). Writes `out` and returns the pixel count.
 */
export function excessOverTarget(
  live: Mask,
  target: Mask,
  width: number,
  height: number,
  dx: number,
  dy: number,
  out: Mask,
): number {
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  let count = 0;
  for (let y = 0; y < height; y++) {
    const ty = y - sy;
    const rowInside = ty >= 0 && ty < height;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!live[i]) {
        out[i] = 0;
        continue;
      }
      const tx = x - sx;
      const inTarget = rowInside && tx >= 0 && tx < width && target[ty * width + tx] === 1;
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

/** Same outline shifted by (dx, dy), e.g. to follow the marker. */
export function shiftMask(src: Mask, width: number, height: number, dx: number, dy: number, out: Mask): void {
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  out.fill(0);
  for (let y = 0; y < height; y++) {
    const ty = y + sy;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < width; x++) {
      if (!src[y * width + x]) continue;
      const tx = x + sx;
      if (tx >= 0 && tx < width) out[ty * width + tx] = 1;
    }
  }
}
