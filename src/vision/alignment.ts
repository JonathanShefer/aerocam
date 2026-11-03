import type { Point } from '../metrics/targetRecorder';

/**
 * Maps a saved silhouette onto the live frame: live = scale × saved + (dx, dy), processing px.
 * The marker sits on the bike, so its centre anchors the bike and the scale ratio between the two
 * sessions tells how much closer or farther the camera stands now.
 */
export interface Alignment {
  scale: number;
  dx: number;
  dy: number;
}

export const IDENTITY: Readonly<Alignment> = Object.freeze({ scale: 1, dx: 0, dy: 0 });

/** Scale ratios outside this range mean a wrong reading, not a moved camera: ignored. */
export const MIN_ALIGN_SCALE = 0.6;
export const MAX_ALIGN_SCALE = 1.7;

export function translation(dx: number, dy: number): Alignment {
  return { scale: 1, dx, dy };
}

/**
 * Alignment from the marker centres (camera px) and the scales (m per camera px) of both frames.
 * Without both centres nothing is known: identity. Without both scales: translation only.
 */
export function alignByMarker(
  savedCenter: Point | null,
  liveCenter: Point | null,
  savedMetersPerPixel: number | null,
  liveMetersPerPixel: number | null,
  cameraToMask: number,
): Alignment {
  if (!savedCenter || !liveCenter) return IDENTITY;
  let scale = savedMetersPerPixel && liveMetersPerPixel ? savedMetersPerPixel / liveMetersPerPixel : 1;
  if (!(scale >= MIN_ALIGN_SCALE && scale <= MAX_ALIGN_SCALE)) scale = 1;
  return {
    scale,
    dx: (liveCenter.x - scale * savedCenter.x) * cameraToMask,
    dy: (liveCenter.y - scale * savedCenter.y) * cameraToMask,
  };
}

/** Where a saved point lands in the live frame. */
export function mapPoint(a: Alignment, p: Point): Point {
  return { x: a.scale * p.x + a.dx, y: a.scale * p.y + a.dy };
}

/**
 * For each live column (or row) the saved column (row) it shows, nearest neighbour; −1 = outside
 * the saved frame. One table per axis keeps the per-pixel work to two lookups.
 */
export function sourceTable(scale: number, offset: number, size: number): Int32Array {
  const table = new Int32Array(size);
  for (let i = 0; i < size; i++) {
    const s = Math.round((i - offset) / scale);
    table[i] = s >= 0 && s < size ? s : -1;
  }
  return table;
}
