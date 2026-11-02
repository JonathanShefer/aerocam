import { RollingMedian } from './smoothing';

/** Chart history: one point per this interval. */
export const HISTORY_STEP_MS = 100;
/** Chart history length. */
export const HISTORY_MS = 60_000;

export interface AreaPoint {
  t: number;
  /** Silhouette pixels at camera resolution, as measured this frame. */
  rawPx: number;
  /** Rolling median of rawPx. */
  smoothPx: number;
}

/**
 * measure → smooth: keeps the rolling median of the silhouette size and a short history for
 * the live chart. Works in pixels; m² is the same series times the current scale², so the
 * chart stays continuous when calibration arrives mid-session.
 */
export class AreaTracker {
  private readonly smoother: RollingMedian;
  private readonly history: AreaPoint[] = [];
  private latest: AreaPoint | null = null;

  constructor(smoothingMs: number) {
    this.smoother = new RollingMedian(smoothingMs);
  }

  setSmoothing(ms: number): void {
    this.smoother.setWindow(ms);
  }

  reset(): void {
    this.smoother.reset();
    this.history.length = 0;
    this.latest = null;
  }

  add(t: number, rawPx: number): AreaPoint {
    const point = { t, rawPx, smoothPx: this.smoother.add(t, rawPx) };
    this.latest = point;
    const last = this.history[this.history.length - 1];
    if (!last || t - last.t >= HISTORY_STEP_MS) {
      this.history.push(point);
      const cutoff = t - HISTORY_MS;
      let drop = 0;
      while (drop < this.history.length && this.history[drop]!.t < cutoff) drop++;
      if (drop > 0) this.history.splice(0, drop);
    }
    return point;
  }

  current(): AreaPoint | null {
    return this.latest;
  }

  points(): readonly AreaPoint[] {
    return this.history;
  }
}
