import type { Corners } from './markerDetector';

/** Window over which marker sizes are combined (median). */
export const SCALE_WINDOW_MS = 2000;
/** Marker not seen for this long = hidden (the last scale is kept). */
export const MARKER_LOST_MS = 1000;
/** Samples needed before the scale counts as locked. */
export const MIN_SCALE_SAMPLES = 5;
/** Scale change vs. the first lock of the session that means "camera moved". */
export const SCALE_DRIFT_WARNING = 0.02;

/** Mean length of the four sides of a marker quad, in pixels. */
export function markerSidePx(corners: Corners): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const p = corners[i]!;
    const q = corners[(i + 1) % 4]!;
    sum += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return sum / 4;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export type MarkerStatus = 'searching' | 'locked' | 'hidden';

export interface MarkerScale {
  status: MarkerStatus;
  /** Meters per camera pixel in the marker's plane; null until locked once. */
  metersPerPixel: number | null;
  /** Median marker side in camera pixels. */
  sidePx: number | null;
  /** Change vs. the first lock of the session (0.03 = +3%). */
  drift: number;
}

/**
 * Turns marker sightings into meters per pixel: median over the last 2 s. The first lock is
 * the session's reference; later changes beyond 2% mean the camera was bumped.
 */
export class MarkerScaleEstimator {
  private samples: { t: number; sidePx: number }[] = [];
  private lastSeen = -Infinity;
  private lastSidePx: number | null = null;
  private referenceSidePx: number | null = null;

  constructor(private markerSideM: number) {}

  /** The printed size changed: the scale follows; drift (measured in pixels) is unaffected. */
  setMarkerSize(markerSideM: number): void {
    this.markerSideM = markerSideM;
  }

  reset(): void {
    this.samples = [];
    this.lastSeen = -Infinity;
    this.lastSidePx = null;
    this.referenceSidePx = null;
  }

  add(t: number, sidePx: number): void {
    if (!(sidePx > 0)) return;
    this.samples.push({ t, sidePx });
    this.lastSeen = t;
    this.prune(t);
    if (this.samples.length >= MIN_SCALE_SAMPLES) {
      this.lastSidePx = median(this.samples.map((s) => s.sidePx));
      this.referenceSidePx ??= this.lastSidePx;
    }
  }

  state(now: number): MarkerScale {
    this.prune(now);
    const sidePx = this.lastSidePx;
    let status: MarkerStatus = 'searching';
    if (sidePx !== null) status = now - this.lastSeen <= MARKER_LOST_MS ? 'locked' : 'hidden';
    const ref = this.referenceSidePx;
    // Marker looks bigger → camera got closer; scale (m/px) shrinks by the same ratio.
    const drift = sidePx !== null && ref !== null ? ref / sidePx - 1 : 0;
    return { status, metersPerPixel: sidePx !== null ? this.markerSideM / sidePx : null, sidePx, drift };
  }

  private prune(now: number): void {
    const cutoff = now - SCALE_WINDOW_MS;
    let drop = 0;
    while (drop < this.samples.length && this.samples[drop]!.t < cutoff) drop++;
    if (drop > 0) this.samples.splice(0, drop);
  }
}

/** Manual calibration: two clicked ends of a ruler (normalized video coords) and its length. */
export function rulerMetersPerPixel(
  a: { u: number; v: number },
  b: { u: number; v: number },
  cameraWidth: number,
  cameraHeight: number,
  lengthM: number,
): number | null {
  const px = Math.hypot((b.u - a.u) * cameraWidth, (b.v - a.v) * cameraHeight);
  if (px < 10 || !(lengthM > 0)) return null;
  return lengthM / px;
}
