/**
 * Framing guide geometry in video pixel coordinates (origin top-left of the raw,
 * un-mirrored camera frame). Pure, so later overlays (masks) share the same space.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FramingGuide {
  /** Vertical line the bike's centerline should sit on. */
  centerlineX: number;
  /** Area the whole rider + bike should stay inside. */
  safeFrame: Rect;
  /** Length of each safe-frame corner bracket arm. */
  cornerArm: number;
  /** Horizontal band where the shoulders should be in aero position. */
  shoulderBand: { top: number; bottom: number };
  /** Stroke width scaled to the frame so lines look the same at any resolution. */
  lineWidth: number;
}

/** Safe-frame inset from each edge, as a fraction of the frame size. */
export const SAFE_FRAME_INSET = 0.05;
/** Shoulder band, as fractions of frame height. Camera at shoulder height → near the middle. */
export const SHOULDER_BAND_TOP = 0.3;
export const SHOULDER_BAND_BOTTOM = 0.44;

export function computeFramingGuide(width: number, height: number): FramingGuide {
  const insetX = width * SAFE_FRAME_INSET;
  const insetY = height * SAFE_FRAME_INSET;
  return {
    centerlineX: width / 2,
    safeFrame: { x: insetX, y: insetY, width: width - 2 * insetX, height: height - 2 * insetY },
    cornerArm: Math.min(width, height) * 0.08,
    shoulderBand: { top: height * SHOULDER_BAND_TOP, bottom: height * SHOULDER_BAND_BOTTOM },
    lineWidth: Math.max(1, height / 360),
  };
}
