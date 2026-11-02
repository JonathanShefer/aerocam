import { median } from '../calibration/scale';
import type { Mask } from '../vision/maskOps';

/** How long the best position is recorded. */
export const TARGET_RECORD_MS = 15_000;
/** A pixel belongs to the averaged target silhouette when it was on in at least this share of frames. */
export const MASK_MAJORITY = 0.5;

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
    this.lastProgress = Math.min(1, elapsed / this.durationMs);
    if (elapsed >= this.durationMs) this.finish();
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
    };
  }
}
