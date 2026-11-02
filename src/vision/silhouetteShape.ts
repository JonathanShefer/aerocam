import type { Mask } from './maskOps';

/** A row counts toward the outline only with at least this many silhouette pixels (ignores specks). */
export const MIN_ROW_PIXELS = 3;

/**
 * What the air sees above the bars: the legs move every pedal stroke and are not part of the
 * position, so the tuck is judged on the upper body. All values in processing pixels.
 */
export interface ShapeMeasures {
  /** Silhouette pixels above `splitRow`. */
  upperPx: number;
  /** First row (from the top) with silhouette: the top of the head / helmet. */
  headTopRow: number | null;
  /** Widest left-to-right extent above `splitRow`: shoulders or elbows. */
  upperWidthPx: number | null;
}

export function measureShape(mask: Mask, width: number, height: number, splitRow: number): ShapeMeasures {
  const split = Math.max(0, Math.min(height, Math.round(splitRow)));
  let upperPx = 0;
  let headTopRow: number | null = null;
  let upperWidthPx: number | null = null;
  for (let y = 0; y < split; y++) {
    let count = 0;
    let left = -1;
    let right = -1;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      count++;
      if (left < 0) left = x;
      right = x;
    }
    upperPx += count;
    if (count >= MIN_ROW_PIXELS) {
      headTopRow ??= y;
      const w = right - left + 1;
      if (upperWidthPx === null || w > upperWidthPx) upperWidthPx = w;
    }
  }
  return { upperPx, headTopRow, upperWidthPx };
}

/** Halfway between the top and bottom silhouette rows: the split when no marker shows the bars. */
export function middleRow(mask: Mask, width: number, height: number): number | null {
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    let count = 0;
    const row = y * width;
    for (let x = 0; x < width && count < MIN_ROW_PIXELS; x++) if (mask[row + x]) count++;
    if (count >= MIN_ROW_PIXELS) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  return top < 0 ? null : (top + bottom) / 2;
}
