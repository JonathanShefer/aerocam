import type { Mask } from '../vision/maskOps';
import { excessOverTarget, maskOutline, shiftMask } from '../vision/targetMask';
import { HoldTracker, type HoldSummary, type StripCell } from './holdTracker';
import { TargetRecorder, type FrameSample, type Point, type RecorderState, type RecordedTarget } from './targetRecorder';
import { classifyDelta, targetDelta, type TargetArea, type TargetDelta, type Zone, type ZoneThresholds } from './zones';

/** Smoothed area this far below the target = rider out of frame → paused. */
export const ABSENT_DELTA = -0.4;

export interface TrainingTarget extends TargetArea {
  mask: Mask;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
}

export interface TrainingFrame extends FrameSample {
  /** Rolling median of areaPx: zones are judged on this, never on the raw value. */
  smoothedPx: number;
}

export interface TrainingReading {
  delta: TargetDelta | null;
  /** null = paused or no target. */
  zone: Zone | null;
  hold: HoldSummary;
  recorder: RecorderState;
  /** Live pixels outside the (aligned) target silhouette, processing px. */
  excessPx: number;
}

/**
 * smooth → classify: compares the live silhouette with the active target, counts the hold, and
 * records new targets. Pure TS; the stage calls update() once per processed frame.
 */
export class TrainingController {
  private target: TrainingTarget | null = null;
  private targetOutline: Mask | null = null;
  private readonly hold = new HoldTracker();
  private readonly recorder = new TargetRecorder();
  private why: Mask | null = null;
  private outline: Mask | null = null;
  private last: TrainingReading = {
    delta: null,
    zone: null,
    hold: this.hold.summary(),
    recorder: { status: 'idle' },
    excessPx: 0,
  };

  constructor(private thresholds: ZoneThresholds) {}

  setThresholds(t: ZoneThresholds): void {
    this.thresholds = t;
  }

  /** New active target: the hold clocks start over. */
  setTarget(target: TrainingTarget | null): void {
    this.target = target;
    this.hold.reset();
    if (target) {
      this.targetOutline = new Uint8Array(target.mask.length);
      maskOutline(target.mask, target.maskWidth, target.maskHeight, this.targetOutline);
    } else {
      this.targetOutline = null;
    }
  }

  hasTarget(): boolean {
    return this.target !== null;
  }

  resetHold(): void {
    this.hold.reset();
  }

  startRecording(): void {
    this.recorder.start();
  }

  cancelRecording(): void {
    this.recorder.cancel();
  }

  takeRecording(): RecordedTarget | null {
    return this.recorder.takeResult();
  }

  update(f: TrainingFrame): TrainingReading {
    this.recorder.add(f);
    const target = this.target;
    let delta: TargetDelta | null = null;
    let zone: Zone | null = null;
    let excessPx = 0;
    if (target) {
      delta = targetDelta(f.smoothedPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, target);
      const present = delta !== null && delta.delta > ABSENT_DELTA;
      if (delta && present && !this.recorder.isRecording) zone = classifyDelta(delta.delta, this.thresholds);
      excessPx = this.updateMasks(f, target);
    }
    this.hold.add(f.t, zone);
    this.last = { delta, zone, hold: this.hold.summary(), recorder: this.recorder.state(), excessPx };
    return this.last;
  }

  reading(): TrainingReading {
    return this.last;
  }

  strip(): readonly StripCell[] {
    return this.hold.stripCells();
  }

  /** "Why" pixels of the last frame (live outside target), or null without a matching target. */
  whyMask(): Mask | null {
    return this.why;
  }

  /** Target outline aligned to the live frame, or null. */
  outlineMask(): Mask | null {
    return this.outline;
  }

  private updateMasks(f: TrainingFrame, target: TrainingTarget): number {
    if (target.maskWidth !== f.maskWidth || target.maskHeight !== f.maskHeight || !this.targetOutline) {
      this.why = null;
      this.outline = null;
      return 0;
    }
    const n = f.maskWidth * f.maskHeight;
    if (!this.why || this.why.length !== n) this.why = new Uint8Array(n);
    if (!this.outline || this.outline.length !== n) this.outline = new Uint8Array(n);
    const { dx, dy } = markerShift(target.markerCenter, f.markerCenter, f.maskWidth / f.cameraWidth);
    shiftMask(this.targetOutline, f.maskWidth, f.maskHeight, dx, dy, this.outline);
    return excessOverTarget(f.silhouette, target.mask, f.maskWidth, f.maskHeight, dx, dy, this.why);
  }
}

/** Shift (processing px) that moves the target onto the live frame, from the two marker centers. */
export function markerShift(targetCenter: Point | null, liveCenter: Point | null, cameraToMask: number): { dx: number; dy: number } {
  if (!targetCenter || !liveCenter) return { dx: 0, dy: 0 };
  return { dx: (liveCenter.x - targetCenter.x) * cameraToMask, dy: (liveCenter.y - targetCenter.y) * cameraToMask };
}
