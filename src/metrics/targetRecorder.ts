import { median } from '../calibration/scale';
import type { Mask } from '../vision/maskOps';
import { measureShape, middleRow } from '../vision/silhouetteShape';
import { RollingMedian } from './smoothing';

/** How long the best position is recorded. */
export const TARGET_RECORD_MS = 15_000;
/** A pixel belongs to the averaged target silhouette when it was on in at least this share of frames. */
export const MASK_MAJORITY = 0.5;
/** Steadiness is measured on the area smoothed like the live zones (default smoothing window). */
export const STEADINESS_SMOOTHING_MS = 3000;

export interface Point {
  x: number;
  y: number;
}

/** What a 15 s recording produces (snapshot and name are added by the UI). */
export interface RecordedTarget {
  /** Median silhouette at camera resolution. */
  areaPx: number;
  /** Median area in m² when calibrated during the recording. */
  areaM2: number | null;
  /** Median scale during the recording. */
  metersPerPixel: number | null;
  cameraWidth: number;
  cameraHeight: number;
  /** Averaged silhouette at processing resolution. */
  mask: Mask;
  maskWidth: number;
  maskHeight: number;
  /** Median marker center (camera px) during the recording, for aligning masks later. */
  markerCenter: Point | null;
  frames: number;
  /** Upper body (above `splitRow`): median area and outline measures, camera px. */
  upper: UpperBody | null;
  /**
   * How steady the position was held, as half the 10–90 % range of the smoothed area over its
   * median (0.01 = ±1 %), on the upper body when measured, else the whole silhouette. This is the
   * noise floor of this setup: zone limits close to it make the colour flicker.
   */
  steadiness: number | null;
}

/** The part of the silhouette that holds the position: above the bars. */
export interface UpperBody {
  /** Split row in processing px when recorded (fallback when no marker is seen later). */
  splitRow: number;
  areaPx: number;
  areaM2: number | null;
  /** Head top above the split line, camera px. */
  headHeightPx: number;
  /** Widest extent above the split line, camera px. */
  widthPx: number;
  /** Centre of the upper body, camera x (raw image, not mirrored); null for older positions. */
  centerXPx: number | null;
}

export interface FrameSample {
  t: number;
  /** Silhouette at camera resolution this frame. */
  areaPx: number;
  metersPerPixel: number | null;
  cameraWidth: number;
  cameraHeight: number;
  silhouette: Mask;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
  /** Bars line in processing px (top of the marker) when the marker is seen; else null. */
  splitRow: number | null;
}

export type RecorderState = { status: 'idle' } | { status: 'recording'; progress: number } | { status: 'done' } | { status: 'failed'; reason: string };

/** Records the target position: median area, median scale and the averaged mask over 15 s. */
export class TargetRecorder {
  private startT: number | null = null;
  private recording = false;
  private areas: number[] = [];
  private areasM2: number[] = [];
  private scales: number[] = [];
  private centersX: number[] = [];
  private centersY: number[] = [];
  private counts: Uint16Array | null = null;
  private size: { cw: number; ch: number; mw: number; mh: number } | null = null;
  private result: RecordedTarget | null = null;
  private failure: string | null = null;
  private lastProgress = 0;
  private split: number | null = null;
  private upperAreas: number[] = [];
  private upperAreasM2: number[] = [];
  private headHeights: number[] = [];
  private widths: number[] = [];
  private centers: number[] = [];
  private readonly wholeSmooth = new RollingMedian(STEADINESS_SMOOTHING_MS);
  private readonly upperSmooth = new RollingMedian(STEADINESS_SMOOTHING_MS);
  private wholeSettled: number[] = [];
  private upperSettled: number[] = [];

  constructor(private readonly durationMs = TARGET_RECORD_MS) {}

  start(): void {
    this.startT = null;
    this.recording = true;
    this.areas = [];
    this.areasM2 = [];
    this.scales = [];
    this.centersX = [];
    this.centersY = [];
    this.counts = null;
    this.size = null;
    this.result = null;
    this.failure = null;
    this.lastProgress = 0;
    this.split = null;
    this.upperAreas = [];
    this.upperAreasM2 = [];
    this.headHeights = [];
    this.widths = [];
    this.centers = [];
    this.wholeSmooth.reset();
    this.upperSmooth.reset();
    this.wholeSettled = [];
    this.upperSettled = [];
  }

  cancel(): void {
    this.recording = false;
    this.result = null;
    this.failure = null;
  }

  get isRecording(): boolean {
    return this.recording;
  }

  state(): RecorderState {
    if (this.recording) return { status: 'recording', progress: this.lastProgress };
    if (this.result) return { status: 'done' };
    if (this.failure) return { status: 'failed', reason: this.failure };
    return { status: 'idle' };
  }

  /** The finished recording, once. */
  takeResult(): RecordedTarget | null {
    const r = this.result;
    this.result = null;
    return r;
  }

  add(s: FrameSample): void {
    if (!this.recording) return;
    if (this.startT === null) {
      this.startT = s.t;
      this.size = { cw: s.cameraWidth, ch: s.cameraHeight, mw: s.maskWidth, mh: s.maskHeight };
      this.counts = new Uint16Array(s.maskWidth * s.maskHeight);
    }
    const size = this.size!;
    if (size.cw !== s.cameraWidth || size.ch !== s.cameraHeight || size.mw !== s.maskWidth || size.mh !== s.maskHeight) {
      this.fail('Camera resolution changed during the recording.');
      return;
    }
    this.areas.push(s.areaPx);
    if (s.metersPerPixel !== null) {
      this.scales.push(s.metersPerPixel);
      this.areasM2.push(s.areaPx * s.metersPerPixel * s.metersPerPixel);
    }
    if (s.markerCenter) {
      this.centersX.push(s.markerCenter.x);
      this.centersY.push(s.markerCenter.y);
    }
    const counts = this.counts!;
    for (let i = 0; i < counts.length; i++) if (s.silhouette[i]) counts[i]!++;
    const elapsed = s.t - this.startT;
    const settled = elapsed >= STEADINESS_SMOOTHING_MS;
    const whole = this.wholeSmooth.add(s.t, s.areaPx);
    if (settled) this.wholeSettled.push(whole);
    const upperPx = this.addUpper(s);
    if (upperPx !== null) {
      const upper = this.upperSmooth.add(s.t, upperPx);
      if (settled) this.upperSettled.push(upper);
    }

    this.lastProgress = Math.min(1, elapsed / this.durationMs);
    if (elapsed >= this.durationMs) this.finish();
  }

  /** Adds the upper-body measures of this frame; returns its upper area (camera px) or null. */
  private addUpper(s: FrameSample): number | null {
    this.split ??= s.splitRow ?? middleRow(s.silhouette, s.maskWidth, s.maskHeight);
    const split = s.splitRow ?? this.split;
    if (split === null) return null;
    const sx = s.cameraWidth / s.maskWidth;
    const sy = s.cameraHeight / s.maskHeight;
    const shape = measureShape(s.silhouette, s.maskWidth, s.maskHeight, split);
    if (shape.headTopRow === null || shape.upperWidthPx === null) return null;
    const px = shape.upperPx * sx * sy;
    this.upperAreas.push(px);
    if (s.metersPerPixel !== null) this.upperAreasM2.push(px * s.metersPerPixel * s.metersPerPixel);
    this.headHeights.push((split - shape.headTopRow) * sy);
    this.widths.push(shape.upperWidthPx * sx);
    if (shape.centerX !== null) this.centers.push(shape.centerX * sx);
    return px;
  }

  private fail(reason: string): void {
    this.recording = false;
    this.failure = reason;
  }

  private finish(): void {
    this.recording = false;
    const size = this.size!;
    const frames = this.areas.length;
    const areaPx = median(this.areas);
    if (!(areaPx > 0)) {
      this.fail('No silhouette was seen — capture the background and get on the bike first.');
      return;
    }
    const need = Math.max(1, Math.ceil(frames * MASK_MAJORITY));
    const counts = this.counts!;
    const mask = new Uint8Array(counts.length);
    for (let i = 0; i < counts.length; i++) mask[i] = counts[i]! >= need ? 1 : 0;
    // m² only when calibrated for most of the recording.
    const calibrated = this.scales.length >= frames / 2;
    const centered = this.centersX.length >= frames / 2;
    const split = this.split;
    const hasUpper = split !== null && this.upperAreas.length >= frames / 2;
    this.result = {
      areaPx,
      areaM2: calibrated ? median(this.areasM2) : null,
      metersPerPixel: calibrated ? median(this.scales) : null,
      cameraWidth: size.cw,
      cameraHeight: size.ch,
      mask,
      maskWidth: size.mw,
      maskHeight: size.mh,
      markerCenter: centered ? { x: median(this.centersX), y: median(this.centersY) } : null,
      frames,
      upper:
        hasUpper
          ? {
              splitRow: split,
              areaPx: median(this.upperAreas),
              areaM2: this.upperAreasM2.length >= frames / 2 ? median(this.upperAreasM2) : null,
              headHeightPx: median(this.headHeights),
              widthPx: median(this.widths),
              centerXPx: this.centers.length ? median(this.centers) : null,
            }
          : null,
      steadiness: steadiness(hasUpper ? this.upperSettled : this.wholeSettled),
    };
  }
}

/** Half the 10–90 % range over the median (0.01 = ±1 %); null with too few samples. */
export function steadiness(values: readonly number[]): number | null {
  if (values.length < 5) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;
  const mid = at(0.5);
  return mid > 0 ? (at(0.9) - at(0.1)) / 2 / mid : null;
}
