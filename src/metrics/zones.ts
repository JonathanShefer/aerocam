import { areaM2 } from './area';

export type Zone = 'green' | 'yellow' | 'red';

export interface ZoneThresholds {
  /** Delta vs. target above which the position is slipping (0.02 = +2%). */
  yellowAbove: number;
  /** Delta vs. target above which the position is far off. */
  redAbove: number;
}

/** Smaller than the target is always green: more compact is never "off". */
export function classifyDelta(delta: number, t: ZoneThresholds): Zone {
  if (delta > t.redAbove) return 'red';
  if (delta > t.yellowAbove) return 'yellow';
  return 'green';
}

/** What the live area is compared with: the saved target's area. */
export interface TargetArea {
  /** Median silhouette at camera resolution. */
  areaPx: number;
  /** Median area in m², null when the target was saved without calibration. */
  areaM2: number | null;
  cameraWidth: number;
  cameraHeight: number;
}

export type DeltaBasis = 'm2' | 'px';

export interface TargetDelta {
  /** Relative change vs. the target (0.03 = 3% bigger). */
  delta: number;
  /** m² when both are calibrated; otherwise pixels (valid only if the camera did not move). */
  basis: DeltaBasis;
}

/**
 * Live area vs. the target. Uses m² when both sides are calibrated (works across sessions);
 * otherwise pixels, which only works at the same camera resolution.
 */
export function targetDelta(
  currentPx: number,
  metersPerPixel: number | null,
  cameraWidth: number,
  cameraHeight: number,
  target: TargetArea,
): TargetDelta | null {
  if (target.areaM2 !== null && target.areaM2 > 0 && metersPerPixel !== null) {
    return { delta: areaM2(currentPx, metersPerPixel) / target.areaM2 - 1, basis: 'm2' };
  }
  if (target.areaPx > 0 && cameraWidth === target.cameraWidth && cameraHeight === target.cameraHeight) {
    return { delta: currentPx / target.areaPx - 1, basis: 'px' };
  }
  return null;
}
