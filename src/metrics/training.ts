import type { Mask } from '../vision/maskOps';
import { excessOverTarget, maskOutline, shiftMask } from '../vision/targetMask';
import { measureShape } from '../vision/silhouetteShape';
import { RollingMedian } from './smoothing';
import { HoldTracker, MAX_STEP_MS, type HoldSummary, type StripCell } from './holdTracker';
import { TargetRecorder, type FrameSample, type Point, type RecorderState, type RecordedTarget, type UpperBody } from './targetRecorder';
import { KindTracker, MIN_KIND_MATCH, overlapScore, pickKind, POSITION_KINDS, RollingMax, type KindScores, type PositionKind } from './positionKind';
import { classifyDelta, targetDelta, type TargetArea, type TargetDelta, type Zone, type ZoneThresholds } from './zones';

/** Smoothed area this far below the target = rider out of frame → paused. */
export const ABSENT_DELTA = -0.4;
/** A break ends by itself after this long back in green. */
export const BREAK_END_GREEN_MS = 2000;

export interface TrainingTarget extends TargetArea {
  mask: Mask;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
  /** Upper-body reference (positions saved before it existed have none). */
  upper: UpperBody | null;
}

/** What the zones are judged on. */
export type ZoneBasis = 'upper' | 'whole';

/** A saved base bar or climbing position, used only to recognise that position. */
export interface KindReference {
  kind: Exclude<PositionKind, 'aero'>;
  mask: Mask;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
}

export interface KindOptions {
  /** Recognise base bar / climbing from the saved positions. */
  detect: boolean;
  /** Base bar counts as red (out of position) instead of being counted apart. */
  baseBarRed: boolean;
  /** Overlap a saved base bar / climbing position needs to be recognised (0..1). */
  minMatch: number;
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
  /** What the delta was measured on (upper body falls back to whole when unavailable). */
  basis: ZoneBasis;
  /**
   * Where the upper body moved vs the target, camera px: up (head top), sideways (centre, + = towards
   * the rider's right; camera moves cancelled by the marker) and width. null without upper-body data.
   */
  shape: { upPx: number; sideRightPx: number | null; widthPx: number } | null;
  /** Change of the whole silhouette vs the target: what CdA scales with (Cd assumed constant). */
  wholeDelta: number | null;
  /** Out of position on purpose (drinking, standing, base bar): not counted, zone is null. */
  onBreak: boolean;
  /** Recognised position; null while paused (no target, out of frame, recording, break). */
  kind: PositionKind | null;
  /** Upper-body overlap (IoU) with the aero target and each saved base bar / climbing position. */
  kindScores: KindScores;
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
    basis: 'whole',
    shape: null,
    wholeDelta: null,
    onBreak: false,
    kind: null,
    kindScores: {},
  };
  private references: KindReference[] = [];
  private kindOptions: KindOptions = { detect: true, baseBarRed: false, minMatch: MIN_KIND_MATCH };
  private readonly kindTracker = new KindTracker();
  private readonly kindPeaks = Object.fromEntries(POSITION_KINDS.map((k) => [k, new RollingMax()])) as Record<PositionKind, RollingMax>;
  private onBreak = false;
  /** Time back in green during a break, ms; the break ends at BREAK_END_GREEN_MS. */
  private breakGreenMs = 0;
  private lastT: number | null = null;
  private readonly upperArea: RollingMedian;
  private readonly headHeight: RollingMedian;
  private readonly upperWidth: RollingMedian;
  private readonly centerX: RollingMedian;
  private zoneBasis: ZoneBasis = 'upper';
  private lastSplit: number | null = null;

  constructor(
    private thresholds: ZoneThresholds,
    smoothingMs = 3000,
  ) {
    this.upperArea = new RollingMedian(smoothingMs);
    this.headHeight = new RollingMedian(smoothingMs);
    this.upperWidth = new RollingMedian(smoothingMs);
    this.centerX = new RollingMedian(smoothingMs);
  }

  setSmoothing(ms: number): void {
    for (const m of [this.upperArea, this.headHeight, this.upperWidth, this.centerX]) m.setWindow(ms);
  }

  setZoneBasis(basis: ZoneBasis): void {
    this.zoneBasis = basis;
  }

  setThresholds(t: ZoneThresholds): void {
    this.thresholds = t;
  }

  /** Saved base bar / climbing positions to recognise. */
  setReferences(refs: readonly KindReference[]): void {
    this.references = [...refs];
    this.resetKinds();
  }

  private resetKinds(): void {
    this.kindTracker.reset();
    for (const k of POSITION_KINDS) this.kindPeaks[k].reset();
  }

  setKindOptions(o: KindOptions): void {
    this.kindOptions = { ...o };
  }

  /** New active target: the hold clocks start over. */
  setTarget(target: TrainingTarget | null): void {
    this.target = target;
    this.hold.reset();
    this.resetKinds();
    for (const m of [this.upperArea, this.headHeight, this.upperWidth, this.centerX]) m.reset();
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

  /** Start or end a break: the clocks pause; it also ends by itself after 2 s back in green. */
  setBreak(on: boolean): void {
    this.onBreak = on;
    this.breakGreenMs = 0;
  }

  get isOnBreak(): boolean {
    return this.onBreak;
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
    let basis: ZoneBasis = 'whole';
    let wholeDelta: number | null = null;
    let shape: TrainingReading['shape'] = null;
    let kind: PositionKind | null = null;
    let kindScores: KindScores = {};
    if (target) {
      delta = targetDelta(f.smoothedPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, target);
      // Presence is judged on the whole silhouette, whatever the zones use.
      wholeDelta = delta?.delta ?? null;
      const upper = this.measureUpper(f, target);
      if (upper && target.upper) {
        let sideRightPx: number | null = null;
        if (upper.centerXPx !== null && target.upper.centerXPx !== null) {
          // Subtract how far the marker (the bike) moved in the image, so only the rider's shift counts.
          const bike = target.markerCenter && f.markerCenter ? f.markerCenter.x - target.markerCenter.x : 0;
          // Camera faces the rider: image right (raw) is the rider's left.
          sideRightPx = -(upper.centerXPx - target.upper.centerXPx - bike);
        }
        shape = { upPx: upper.headPx - target.upper.headHeightPx, sideRightPx, widthPx: upper.widthPx - target.upper.widthPx };
        if (this.zoneBasis === 'upper' && delta) {
          const upperTarget = { ...target, areaPx: target.upper.areaPx, areaM2: target.upper.areaM2 };
          const d = targetDelta(upper.areaPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, upperTarget);
          if (d) {
            delta = d;
            basis = 'upper';
          }
        }
      }
      const present = wholeDelta !== null && wholeDelta > ABSENT_DELTA;
      if (delta && present && !this.recorder.isRecording) {
        zone = classifyDelta(delta.delta, this.thresholds);
        kindScores = this.scoreKinds(f, target);
        kind = this.kindTracker.update(f.t, pickKind(kindScores, this.kindOptions.minMatch));
        if (kind === 'climb' || (kind === 'basebar' && !this.kindOptions.baseBarRed)) zone = null;
        else if (kind === 'basebar') zone = 'red';
      }
      excessPx = this.updateMasks(f, target);
    }
    const dt = this.lastT === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, f.t - this.lastT));
    this.lastT = f.t;
    if (this.onBreak) {
      this.breakGreenMs = zone === 'green' ? this.breakGreenMs + dt : 0;
      if (this.breakGreenMs >= BREAK_END_GREEN_MS) this.setBreak(false);
      else {
        zone = null;
        kind = null;
      }
    }
    this.hold.add(f.t, zone, kind);
    this.last = {
      delta,
      zone,
      hold: this.hold.summary(),
      recorder: this.recorder.state(),
      excessPx,
      basis,
      shape,
      wholeDelta,
      onBreak: this.onBreak,
      kind,
      kindScores,
    };
    return this.last;
  }

  reading(): TrainingReading {
    return this.last;
  }

  strip(): readonly StripCell[] {
    return this.hold.stripCells();
  }

  /** Bars line used in the last frame, processing px (null without one). */
  splitRow(): number | null {
    return this.target ? this.lastSplit : null;
  }

  /** "Why" pixels of the last frame (live outside target), or null without a matching target. */
  whyMask(): Mask | null {
    return this.why;
  }

  /** Target outline aligned to the live frame, or null. */
  outlineMask(): Mask | null {
    return this.outline;
  }

  /** Smoothed upper-body area and outline, camera px; null without a split line or a silhouette. */
  private measureUpper(
    f: TrainingFrame,
    target: TrainingTarget,
  ): { areaPx: number; headPx: number; widthPx: number; centerXPx: number | null } | null {
    const split = f.splitRow ?? target.upper?.splitRow ?? null;
    this.lastSplit = split;
    if (split === null) return null;
    const s = measureShape(f.silhouette, f.maskWidth, f.maskHeight, split);
    if (s.headTopRow === null || s.upperWidthPx === null) return null;
    const sx = f.cameraWidth / f.maskWidth;
    const sy = f.cameraHeight / f.maskHeight;
    return {
      areaPx: this.upperArea.add(f.t, s.upperPx * sx * sy),
      headPx: this.headHeight.add(f.t, (split - s.headTopRow) * sy),
      widthPx: this.upperWidth.add(f.t, s.upperWidthPx * sx),
      centerXPx: s.centerX === null ? null : this.centerX.add(f.t, s.centerX * sx),
    };
  }

  /** Upper-body overlap with the aero target and the saved base bar / climbing positions, each aligned by the marker. */
  private scoreKinds(f: TrainingFrame, target: TrainingTarget): KindScores {
    if (!this.kindOptions.detect || this.references.length === 0) return {};
    const scores: KindScores = {};
    const maxRow = this.lastSplit ?? f.maskHeight;
    const toMask = f.maskWidth / f.cameraWidth;
    const score = (r: { mask: Mask; maskWidth: number; maskHeight: number; markerCenter: Point | null }) => {
      if (r.maskWidth !== f.maskWidth || r.maskHeight !== f.maskHeight) return null;
      const { dx, dy } = markerShift(r.markerCenter, f.markerCenter, toMask);
      return overlapScore(f.silhouette, r.mask, f.maskWidth, f.maskHeight, dx, dy, maxRow);
    };
    const aero = score(target);
    if (aero === null) return {};
    scores.aero = aero;
    for (const ref of this.references) {
      const s = score(ref);
      if (s !== null) scores[ref.kind] = Math.max(scores[ref.kind] ?? 0, s);
    }
    // Best match over the last pedal stroke per kind.
    for (const k of POSITION_KINDS) {
      const s = scores[k];
      if (s !== undefined) scores[k] = this.kindPeaks[k].add(f.t, s);
    }
    return scores;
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
