/**
 * How far the camera is from the base bar, from the picture alone — no tape measure.
 *
 * Pinhole camera: an object of size S at distance D spans S·f/D pixels (f = focal length in px),
 * so metres-per-pixel at a plane is D / f.
 *
 * 1. Two planes: the extension tips sit `ahead` m in front of the bar. Their m/px is (D − ahead)/f,
 *    the bar's is D/f, so r = mppBar / mppTips = D / (D − ahead)  →  D = ahead · r / (r − 1).
 * 2. One known size + the lens: D = f · S / sidePx. The lens never changes, so f is learned once
 *    from (1) and from then on the marker alone gives D every session.
 */

/** f as a share of the frame width when nothing was learned yet: a typical ~70° laptop webcam. */
export const DEFAULT_FOCAL_PER_WIDTH = 0.72;
/** Distances the setup can have (1.5–2.5 m asked); anything outside is a bad click. */
export const MIN_DISTANCE_M = 0.8;
export const MAX_DISTANCE_M = 5;

export type DistanceSource = 'tips+bar' | 'marker' | 'marker (lens estimate)' | 'default';

export interface CameraDistance {
  meters: number;
  source: DistanceSource;
}

const plausible = (d: number) => Number.isFinite(d) && d >= MIN_DISTANCE_M && d <= MAX_DISTANCE_M;

/** Distance to the far plane from both planes' raw m/px; null when they barely differ or it is implausible. */
export function distanceFromTwoPlanes(mppFar: number, mppNear: number, aheadM: number): number | null {
  if (!(mppFar > 0) || !(mppNear > 0) || !(aheadM > 0)) return null;
  const r = mppFar / mppNear;
  // Under 1% apart the noise of a click decides everything.
  if (r < 1.01) return null;
  const d = (aheadM * r) / (r - 1);
  return plausible(d) ? d : null;
}

/** Focal length (px) from a size seen at a known distance. */
export function focalFromDistance(sidePx: number, sizeM: number, distanceM: number): number {
  return (sidePx * distanceM) / sizeM;
}

/** Distance from a size and the lens; null when implausible. */
export function distanceFromFocal(focalPx: number, sizeM: number, sidePx: number): number | null {
  if (!(focalPx > 0) || !(sizeM > 0) || !(sidePx > 0)) return null;
  const d = (focalPx * sizeM) / sidePx;
  return plausible(d) ? d : null;
}

export interface DistanceInputs {
  /** Raw m/px of the clicked base bar and extension tips (before any depth correction). */
  barMpp: number | null;
  tipsMpp: number | null;
  tipsAheadM: number | null;
  /** Marker side in camera px and its printed size. */
  markerSidePx: number | null;
  markerSizeM: number;
  /** Learned lens, as a share of the frame width (null = not learned yet). */
  focalPerWidth: number | null;
  cameraWidth: number;
}

/** Best distance available now: both planes, else the marker with the learned (or typical) lens, else 2 m. */
export function cameraDistance(i: DistanceInputs): CameraDistance {
  if (i.barMpp !== null && i.tipsMpp !== null && i.tipsAheadM !== null) {
    const d = distanceFromTwoPlanes(i.barMpp, i.tipsMpp, i.tipsAheadM);
    if (d !== null) return { meters: d, source: 'tips+bar' };
  }
  if (i.markerSidePx !== null) {
    const learned = i.focalPerWidth !== null;
    const d = distanceFromFocal((i.focalPerWidth ?? DEFAULT_FOCAL_PER_WIDTH) * i.cameraWidth, i.markerSizeM, i.markerSidePx);
    if (d !== null) return { meters: d, source: learned ? 'marker' : 'marker (lens estimate)' };
  }
  return { meters: 2, source: 'default' };
}
