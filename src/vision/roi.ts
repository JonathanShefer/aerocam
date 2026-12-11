/**
 * Region of interest. Stored normalized (0..1) in raw, un-mirrored video coordinates,
 * so it survives resolution changes and the mirror toggle.
 */

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Integer pixel rect; x1/y1 are exclusive. */
export interface PixelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Smaller than this (fraction of frame side) is treated as an accidental click. */
export const MIN_ROI_SIDE = 0.03;

/**
 * Rider and bike never fit in less than this share of the frame. A smaller area to measure is treated
 * as drawn by mistake: it is not saved, and one already saved is ignored (it made every ride read "paused").
 */
export const MIN_ROI_AREA = 0.15;

export function roiBigEnough(roi: NormalizedRect): boolean {
  return roi.width * roi.height >= MIN_ROI_AREA;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function fullFrame(width: number, height: number): PixelRect {
  return { x0: 0, y0: 0, x1: width, y1: height };
}

export function roiToPixels(roi: NormalizedRect | null, width: number, height: number): PixelRect {
  if (roi === null) return fullFrame(width, height);
  const x0 = Math.round(clamp01(roi.x) * width);
  const y0 = Math.round(clamp01(roi.y) * height);
  const x1 = Math.round(clamp01(roi.x + roi.width) * width);
  const y1 = Math.round(clamp01(roi.y + roi.height) * height);
  return { x0, y0, x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

export function pixelRectArea(r: PixelRect): number {
  return (r.x1 - r.x0) * (r.y1 - r.y0);
}

export interface UV {
  u: number;
  v: number;
}

/** Rectangle spanned by two drag points, clamped to the frame. */
export function rectFromPoints(p: UV, q: UV): NormalizedRect {
  const x0 = clamp01(Math.min(p.u, q.u));
  const y0 = clamp01(Math.min(p.v, q.v));
  const x1 = clamp01(Math.max(p.u, q.u));
  const y1 = clamp01(Math.max(p.v, q.v));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function isUsableRoi(roi: NormalizedRect): boolean {
  return roi.width >= MIN_ROI_SIDE && roi.height >= MIN_ROI_SIDE;
}

/** Pointer position on the displayed stage → normalized raw-video coordinates. */
export function pointerToVideoUV(
  clientX: number,
  clientY: number,
  box: { left: number; top: number; width: number; height: number },
  mirrored: boolean,
): UV {
  const u = clamp01((clientX - box.left) / box.width);
  const v = clamp01((clientY - box.top) / box.height);
  return { u: mirrored ? 1 - u : u, v };
}
