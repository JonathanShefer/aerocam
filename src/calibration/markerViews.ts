import type { Corners } from './markerDetector';
import { markerSidePx } from './scale';

/**
 * Which part of the camera frame the detector looks at, and how much it is enlarged.
 * The detector misses markers under ~42 px, so small ones are searched at 2×.
 */
export interface DetectionView {
  x0: number;
  y0: number;
  width: number;
  height: number;
  /** Canvas pixels per camera pixel. */
  scale: number;
}

/** Quarter views overlap by this share of the frame, so a marker is never cut in all of them. */
const QUARTER_SPAN = 0.6;
/** While tracking, enlarge the crop until the marker is at least this big. */
const MIN_TRACKED_SIDE_PX = 80;
const MAX_TRACK_SCALE = 3;
/** Crop margin around the marker, in marker sides. */
const CROP_MARGIN_SIDES = 1.5;
const MIN_CROP_PX = 160;
/**
 * Detected corners sit on the centers of the outermost black pixels; the printed edge is half
 * a pixel further out on each side, so the side is 1 (canvas) pixel longer.
 */
export const CONTOUR_EDGE_PX = 1;

/** Search cycle: whole frame at 1×, then four overlapping quarters at 2×. */
export function searchViews(width: number, height: number): DetectionView[] {
  const w = Math.round(width * QUARTER_SPAN);
  const h = Math.round(height * QUARTER_SPAN);
  const views: DetectionView[] = [{ x0: 0, y0: 0, width, height, scale: 1 }];
  for (const y0 of [0, height - h]) for (const x0 of [0, width - w]) views.push({ x0, y0, width: w, height: h, scale: 2 });
  return views;
}

/** Crop around the last marker position, enlarged so the marker is big enough to read. */
export function trackingView(corners: Corners, width: number, height: number): DetectionView {
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const side = markerSidePx(corners);
  const margin = Math.max(MIN_CROP_PX / 2, side * CROP_MARGIN_SIDES);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - margin));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - margin));
  const x1 = Math.min(width, Math.ceil(Math.max(...xs) + margin));
  const y1 = Math.min(height, Math.ceil(Math.max(...ys) + margin));
  const scale = Math.min(MAX_TRACK_SCALE, Math.max(1, MIN_TRACKED_SIDE_PX / Math.max(side, 1)));
  return { x0, y0, width: x1 - x0, height: y1 - y0, scale };
}

/** Corners found in the view's canvas → camera pixels. */
export function viewToCamera(corners: Corners, view: DetectionView): Corners {
  const map = (p: { x: number; y: number }) => ({ x: view.x0 + p.x / view.scale, y: view.y0 + p.y / view.scale });
  return [map(corners[0]), map(corners[1]), map(corners[2]), map(corners[3])];
}

/** True marker side in camera pixels from corners found in a view (edge correction applied). */
export function markerSideInCamera(canvasCorners: Corners, view: DetectionView): number {
  return (markerSidePx(canvasCorners) + CONTOUR_EDGE_PX) / view.scale;
}
