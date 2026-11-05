import type { Mask } from './maskOps';
import type { PixelRect } from './roi';

/** Room around the rider, as a share of the frame width: covers movement until the next box arrives. */
export const BOX_MARGIN_SHARE = 0.06;
/** Box edges snap to this grid, so small movements do not change the box. */
const BOX_GRID = 16;
/** A box this much larger (by area) than needed shrinks; a smaller excess is kept. */
const BOX_SHRINK_RATIO = 1.3;

export function boxWidth(box: PixelRect): number {
  return box.x1 - box.x0;
}

export function boxHeight(box: PixelRect): number {
  return box.y1 - box.y0;
}

export function coversFrame(box: PixelRect, width: number, height: number): boolean {
  return box.x0 <= 0 && box.y0 <= 0 && box.x1 >= width && box.y1 >= height;
}

/** Smallest rect holding every set pixel, moved by the offset. Null for an empty mask. */
export function maskBounds(mask: Mask, width: number, height: number, offsetX = 0, offsetY = 0): PixelRect | null {
  let x0 = width;
  let y0 = -1;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0) continue;
    if (y0 < 0) y0 = y;
    y1 = y;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
  }
  if (y0 < 0) return null;
  return { x0: x0 + offsetX, y0: y0 + offsetY, x1: x1 + 1 + offsetX, y1: y1 + 1 + offsetY };
}

/** Where the AI model sees the person, in frame pixels. Null when it sees nothing. */
export function confidenceBounds(
  confidence: Float32Array,
  srcWidth: number,
  srcHeight: number,
  threshold: number,
  frameWidth: number,
  frameHeight: number,
): PixelRect | null {
  let x0 = srcWidth;
  let y0 = srcHeight;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < srcHeight; y++) {
    for (let x = 0; x < srcWidth; x++) {
      if (confidence[y * srcWidth + x]! <= threshold) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return {
    x0: Math.floor((x0 * frameWidth) / srcWidth),
    y0: Math.floor((y0 * frameHeight) / srcHeight),
    x1: Math.ceil(((x1 + 1) * frameWidth) / srcWidth),
    y1: Math.ceil(((y1 + 1) * frameHeight) / srcHeight),
  };
}

const snapDown = (v: number) => Math.floor(v / BOX_GRID) * BOX_GRID;
const snapUp = (v: number) => Math.ceil(v / BOX_GRID) * BOX_GRID;

/**
 * The part of the frame worth full-resolution work: everything seen, plus a margin, on a grid.
 * The previous box stays while it still holds the rider and is not much too big, so the
 * buffers and the plate crop rarely change. Null when nothing is seen: look at the whole frame.
 */
export function nextRiderBox(
  seen: ReadonlyArray<PixelRect | null>,
  previous: PixelRect | null,
  width: number,
  height: number,
): PixelRect | null {
  const parts = seen.filter((r): r is PixelRect => r !== null);
  if (parts.length === 0) return null;
  const margin = Math.round(BOX_MARGIN_SHARE * width);
  const needed: PixelRect = {
    x0: Math.max(0, snapDown(Math.min(...parts.map((r) => r.x0)) - margin)),
    y0: Math.max(0, snapDown(Math.min(...parts.map((r) => r.y0)) - margin)),
    x1: Math.min(width, snapUp(Math.max(...parts.map((r) => r.x1)) + margin)),
    y1: Math.min(height, snapUp(Math.max(...parts.map((r) => r.y1)) + margin)),
  };
  if (previous) {
    const holds = previous.x0 <= needed.x0 && previous.y0 <= needed.y0 && previous.x1 >= needed.x1 && previous.y1 >= needed.y1;
    const areaRatio = (boxWidth(previous) * boxHeight(previous)) / (boxWidth(needed) * boxHeight(needed));
    if (holds && areaRatio < BOX_SHRINK_RATIO) return previous;
  }
  return needed;
}

/**
 * Where the rider and bike can be: the person's box widened sideways (handlebars,
 * wheels) and extended down to the bottom of the frame (bike, legs). Anything flagged
 * outside it is background lighting up. Null if no person is visible.
 */
export function riderZone(person: Mask, width: number, height: number, minPixels = 1): PixelRect | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!person[row + x]) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count < minPixels) return null;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  return {
    x0: Math.max(0, Math.floor(x0 - 0.6 * bw)),
    y0: Math.max(0, Math.floor(y0 - 0.15 * bh)),
    x1: Math.min(width, Math.ceil(x1 + 1 + 0.6 * bw)),
    y1: height,
  };
}
