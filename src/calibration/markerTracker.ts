import { MarkerDetector, type Corners } from './markerDetector';
import { markerSideInCamera, searchViews, trackingView, viewToCamera, type DetectionView } from './markerViews';
import { MarkerScaleEstimator, type MarkerScale } from './scale';

/** Look for the marker this often while it is being tracked (small crop, a few ms). */
const TRACK_INTERVAL_MS = 100;
/** One search view per this interval while it is lost (~15–25 ms each). */
const SEARCH_INTERVAL_MS = 500;

export interface MarkerReading extends MarkerScale {
  /**
   * Last seen corners in camera pixels; kept through missed detections while the scale is known
   * (locked or hidden), like the scale itself. Null while searching.
   */
  corners: Corners | null;
  /** Time of the last detection run. */
  detectMs: number;
}

/**
 * capture → calibrate: finds the ArUco marker at camera resolution a few times per second and
 * keeps the session's scale. Calibration lives only as long as this object (one app session).
 */
export class MarkerTracker {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly detector = new MarkerDetector();
  private readonly estimator: MarkerScaleEstimator;
  private lastRun = -Infinity;
  /** Where to look next; null after a miss (search again). */
  private corners: Corners | null = null;
  /** Last good sighting, kept through misses for alignment. */
  private lastSeen: Corners | null = null;
  private searchIndex = 0;
  private detectMs = 0;

  constructor(markerSideM: number) {
    this.estimator = new MarkerScaleEstimator(markerSideM);
    this.canvas = document.createElement('canvas');
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
  }

  setMarkerSize(markerSideM: number): void {
    this.estimator.setMarkerSize(markerSideM);
  }

  /** Camera moved or resolution changed: start over. */
  reset(): void {
    this.estimator.reset();
    this.corners = null;
    this.lastSeen = null;
    this.lastRun = -Infinity;
    this.searchIndex = 0;
  }

  /** Call once per camera frame; runs detection only when due. */
  process(video: HTMLVideoElement, now: number): void {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w === 0 || h === 0) return;
    const tracking = this.corners !== null;
    if (now - this.lastRun < (tracking ? TRACK_INTERVAL_MS : SEARCH_INTERVAL_MS)) return;
    this.lastRun = now;
    const t0 = performance.now();

    let view: DetectionView;
    if (this.corners) {
      view = trackingView(this.corners, w, h);
    } else {
      const views = searchViews(w, h);
      view = views[this.searchIndex % views.length]!;
      this.searchIndex++;
    }
    const found = this.detect(video, view);
    if (found) {
      this.corners = viewToCamera(found, view);
      this.lastSeen = this.corners;
      this.estimator.add(now, markerSideInCamera(found, view));
      this.searchIndex = 0;
    } else {
      // Lost: go back to searching, starting with the whole frame.
      this.corners = null;
    }
    this.detectMs = performance.now() - t0;
  }

  reading(now: number): MarkerReading {
    const scale = this.estimator.state(now);
    return { ...scale, corners: scale.status === 'searching' ? null : this.lastSeen, detectMs: this.detectMs };
  }

  private detect(video: HTMLVideoElement, view: DetectionView): Corners | null {
    const cw = Math.round(view.width * view.scale);
    const ch = Math.round(view.height * view.scale);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.ctx.drawImage(video, view.x0, view.y0, view.width, view.height, 0, 0, cw, ch);
    return this.detector.find(this.ctx.getImageData(0, 0, cw, ch));
  }
}
