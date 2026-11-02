import type { Mask } from './maskOps';

/**
 * Binary morphology with a square (2r+1)² kernel, done as two separable 1-D passes
 * with running counts, so cost is O(pixels) regardless of radius. Both passes walk
 * memory row by row (cache-friendly). Windows are clipped at the frame edge, so
 * objects touching the edge don't erode away.
 */

/** Row pass: dst = dilate/erode of each row along x. */
function rowPass(src: Mask, dst: Mask, width: number, height: number, r: number, dilating: boolean): void {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) count += src[row + x]!;
    for (let x = 0; x < width; x++) {
      const window = (x + r >= width ? width - 1 : x + r) - (x - r < 0 ? 0 : x - r) + 1;
      dst[row + x] = dilating ? (count > 0 ? 1 : 0) : count === window ? 1 : 0;
      if (x + r + 1 < width) count += src[row + x + r + 1]!;
      if (x - r >= 0) count -= src[row + x - r]!;
    }
  }
}

/** Column pass: same along y, keeping one running count per column. */
function columnPass(src: Mask, dst: Mask, width: number, height: number, r: number, dilating: boolean): void {
  const counts = new Int32Array(width);
  for (let y = 0; y <= Math.min(r, height - 1); y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) counts[x]! += src[row + x]!;
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const window = (y + r >= height ? height - 1 : y + r) - (y - r < 0 ? 0 : y - r) + 1;
    if (dilating) for (let x = 0; x < width; x++) dst[row + x] = counts[x]! > 0 ? 1 : 0;
    else for (let x = 0; x < width; x++) dst[row + x] = counts[x] === window ? 1 : 0;
    if (y + r + 1 < height) {
      const add = (y + r + 1) * width;
      for (let x = 0; x < width; x++) counts[x]! += src[add + x]!;
    }
    if (y - r >= 0) {
      const remove = (y - r) * width;
      for (let x = 0; x < width; x++) counts[x]! -= src[remove + x]!;
    }
  }
}

export function dilate(src: Mask, dst: Mask, width: number, height: number, r: number, tmp: Mask): void {
  rowPass(src, tmp, width, height, r, true);
  columnPass(tmp, dst, width, height, r, true);
}

export function erode(src: Mask, dst: Mask, width: number, height: number, r: number, tmp: Mask): void {
  rowPass(src, tmp, width, height, r, false);
  columnPass(tmp, dst, width, height, r, false);
}

/** Opening (erode → dilate), in place: removes specks smaller than the kernel. */
export function openMask(mask: Mask, width: number, height: number, r: number, tmpA: Mask, tmpB: Mask): void {
  if (r <= 0) return;
  erode(mask, tmpA, width, height, r, tmpB);
  dilate(tmpA, mask, width, height, r, tmpB);
}

/** Closing (dilate → erode), in place: fills gaps and holes narrower than the kernel. */
export function closeMask(mask: Mask, width: number, height: number, r: number, tmpA: Mask, tmpB: Mask): void {
  if (r <= 0) return;
  dilate(mask, tmpA, width, height, r, tmpB);
  erode(tmpA, mask, width, height, r, tmpB);
}
