import { alignByMarker, mapPoint, type Alignment } from '../vision/alignment';
import type { Mask } from '../vision/maskOps';
import { excessOverTarget, maskOutline, warpMask } from '../vision/targetMask';
import { measureShape } from '../vision/silhouetteShape';
import { RollingMedian } from './smoothing';
import { HoldTracker, MAX_STEP_MS, type HoldSummary, type StripCell } from './holdTracker';
import { TargetRecorder, type FrameSample, type Point, type RecorderState, type RecordedTarget, type UpperBody } from './targetRecorder';
import { KindTracker, MIN_KIND_MATCH, overlapScore, pickKind, POSITION_KINDS, RollingMax, type KindScores, type PositionKind } from './positionKind';
import { targetDelta, ZoneClassifier, type TargetArea, type TargetDelta, type Zone, type ZoneThresholds } from './zones';

/** Smoothed area this far below the target = rider out of frame → paused. */
export const ABSENT_DELTA = -0.4;
/** A break ends by itself after this long back in green. */
export const BREAK_END_GREEN_MS = 2000;
/** This long clearly more compact than the target (below −yellow limit) → suggest recording a new one. */
export const NEW_BEST_MS = 30_000;
/** A drop bigger than this is a mask losing a part (an arm into the background), not a better tuck. */
export const NEW_BEST_MAX_DROP = 0.15;

export interface TrainingTarget extends TargetArea {
  mask: Mask;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
  /** Scale when recorded (m per camera px): lets a target from another session be scaled to this one. */
  metersPerPixel: number | null;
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
  metersPerPixel: number | null;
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
  /** Clearly more compact than the target for NEW_BEST_MS: worth recording a new target. */
  newBest: boolean;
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
  /** Where yellow and red start: the target outline grown by each limit, fixed once placed (see drawLimitLines). */
  private limitLines: { yellow: Mask; red: Mask } | null = null;
  private limitAlign: Alignment | null = null;
  private limitAlignByMarker = false;
  /** Limits and size the lines were drawn for; anything else redraws them. */
  private limitLinesFor = '';
  private showLimits = false;
  /** Point the target grows from for the limit lines (target mask px): bars line centre, else the centroid. */
  private growFrom: Point = { x: 0, y: 0 };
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
    newBest: false,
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
  private readonly zones = new ZoneClassifier();
  /** Time in a row clearly below the target, ms. */
  private belowMs = 0;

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
    this.zones.reset();
    this.belowMs = 0;
    for (const m of [this.upperArea, this.headHeight, this.upperWidth, this.centerX]) m.reset();
    this.limitLines = null;
    this.limitAlign = null;
    this.limitAlignByMarker = false;
    if (target) {
      this.targetOutline = new Uint8Array(target.mask.length);
      maskOutline(target.mask, target.maskWidth, target.maskHeight, this.targetOutline);
      this.growFrom = growthAnchor(target);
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
    this.zones.reset();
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
    const dt = this.lastT === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, f.t - this.lastT));
    this.lastT = f.t;
    let delta: TargetDelta | null = null;
    let zone: Zone | null = null;
    let excessPx = 0;
    let basis: ZoneBasis = 'whole';
    let wholeDelta: number | null = null;
    let shape: TrainingReading['shape'] = null;
    let kind: PositionKind | null = null;
    let kindScores: KindScores = {};
    let newBest = false;
    if (target) {
      delta = targetDelta(f.smoothedPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, target);
      // Presence is judged on the whole silhouette, whatever the zones use.
      wholeDelta = delta?.delta ?? null;
      // The camera may stand closer or farther than when the target was saved: map it by the marker.
      const align = alignByMarker(target.markerCenter, f.markerCenter, target.metersPerPixel, f.metersPerPixel, 1);
      const upper = this.measureUpper(f, target, align);
      let rawUpperDelta: number | null = null;
      if (upper && target.upper) {
        let sideRightPx: number | null = null;
        if (upper.centerXPx !== null && target.upper.centerXPx !== null) {
          // Where the target's centre lands now (follows the bike via the marker), so only the rider's shift counts.
          const expected = mapPoint(align, { x: target.upper.centerXPx, y: 0 }).x;
          // Camera faces the rider: image right (raw) is the rider's left.
          sideRightPx = -(upper.centerXPx - expected);
        }
        shape = {
          upPx: upper.headPx - align.scale * target.upper.headHeightPx,
          sideRightPx,
          widthPx: upper.widthPx - align.scale * target.upper.widthPx,
        };
        if (this.zoneBasis === 'upper' && delta) {
          const upperTarget = { ...target, areaPx: target.upper.areaPx, areaM2: target.upper.areaM2 };
          const d = targetDelta(upper.areaPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, upperTarget);
          if (d) {
            delta = d;
            basis = 'upper';
            rawUpperDelta = targetDelta(upper.rawAreaPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, upperTarget)?.delta ?? null;
          }
        }
      }
      // The smoothed area lags ~1.5 s when the rider leaves; the raw frame stops the clocks at once.
      const raw = targetDelta(f.areaPx, f.metersPerPixel, f.cameraWidth, f.cameraHeight, target);
      const wholePresent = wholeDelta !== null && wholeDelta > ABSENT_DELTA && raw !== null && raw.delta > ABSENT_DELTA;
      // The whole silhouette can lose the legs and bike for a moment (head dropped low, mask split in
      // two): while the upper body is still there the rider is too. Off the bike it is only the bars.
      // Like the whole silhouette, this frame's raw area decides, so leaving is not held up by the median.
      const upperPresent =
        basis === 'upper' && delta !== null && delta.delta > ABSENT_DELTA && rawUpperDelta !== null && rawUpperDelta > ABSENT_DELTA;
      const present = wholePresent || upperPresent;
      if (delta && present && !this.recorder.isRecording) {
        zone = this.zones.classify(delta.delta, this.thresholds);
        const better = delta.delta < -this.thresholds.yellowAbove && delta.delta > -NEW_BEST_MAX_DROP;
        this.belowMs = better ? this.belowMs + dt : 0;
        newBest = this.belowMs >= NEW_BEST_MS;
        kindScores = this.scoreKinds(f, target);
        kind = this.kindTracker.update(f.t, pickKind(kindScores, this.kindOptions.minMatch));
        if (kind === 'climb' || (kind === 'basebar' && !this.kindOptions.baseBarRed)) zone = null;
        else if (kind === 'basebar') zone = 'red';
      } else {
        // Paused (out of frame, recording): judge afresh on return, without the old zone's hysteresis.
        this.zones.reset();
        this.belowMs = 0;
      }
      excessPx = this.updateMasks(f, target);
    }
    if (this.onBreak) {
      this.breakGreenMs = zone === 'green' ? this.breakGreenMs + dt : 0;
      if (this.breakGreenMs >= BREAK_END_GREEN_MS) this.setBreak(false);
      else {
        zone = null;
        kind = null;
      }
    }
    this.hold.add(f.t, zone, kind, this.onBreak);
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
      newBest,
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

  /** Draw the yellow / red limit lines. */
  setShowLimits(on: boolean): void {
    this.showLimits = on;
    if (!on) this.limitLines = null;
  }

  /** Dashed-line masks where yellow and red start, or null when off / no matching target. */
  limitMasks(): { yellow: Mask; red: Mask } | null {
    return this.limitLines;
  }

  /** Target outline aligned to the live frame, or null. */
  outlineMask(): Mask | null {
    return this.outline;
  }

  /** Smoothed upper-body area and outline (plus this frame's raw area), camera px; null without a split line or a silhouette. */
  private measureUpper(
    f: TrainingFrame,
    target: TrainingTarget,
    align: Alignment,
  ): { areaPx: number; rawAreaPx: number; headPx: number; widthPx: number; centerXPx: number | null } | null {
    // Compare like with like: the target's own bars line, moved with the marker to where it lands
    // now. A line the rider drags later applies to new recordings, never to an old target's area.
    // Without a marker on both sides the saved line cannot be placed: the line set now knows the bars.
    // The saved row is in the target's own mask rows, which can differ from the live mask.
    const savedRow = target.upper ? (target.upper.splitRow * f.maskHeight) / target.maskHeight : null;
    const saved = savedRow === null ? null : align.scale * savedRow + (align.dy * f.maskHeight) / f.cameraHeight;
    const linked = target.markerCenter !== null && f.markerCenter !== null;
    const split = linked ? (saved ?? f.splitRow) : (f.splitRow ?? saved);
    this.lastSplit = split;
    if (split === null) return null;
    const s = measureShape(f.silhouette, f.maskWidth, f.maskHeight, split);
    if (s.headTopRow === null || s.upperWidthPx === null) return null;
    const sx = f.cameraWidth / f.maskWidth;
    const sy = f.cameraHeight / f.maskHeight;
    const rawAreaPx = s.upperPx * sx * sy;
    return {
      areaPx: this.upperArea.add(f.t, rawAreaPx),
      rawAreaPx,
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
    const score = (r: { mask: Mask; maskWidth: number; maskHeight: number; markerCenter: Point | null; metersPerPixel: number | null }) => {
      if (r.maskWidth !== f.maskWidth || r.maskHeight !== f.maskHeight) return null;
      const align = alignByMarker(r.markerCenter, f.markerCenter, r.metersPerPixel, f.metersPerPixel, toMask);
      return overlapScore(f.silhouette, r.mask, f.maskWidth, f.maskHeight, align, maxRow);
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
      this.limitLines = null;
      return 0;
    }
    const n = f.maskWidth * f.maskHeight;
    if (!this.why || this.why.length !== n) this.why = new Uint8Array(n);
    if (!this.outline || this.outline.length !== n) this.outline = new Uint8Array(n);
    const align = alignByMarker(target.markerCenter, f.markerCenter, target.metersPerPixel, f.metersPerPixel, f.maskWidth / f.cameraWidth);
    warpMask(this.targetOutline, f.maskWidth, f.maskHeight, align, this.outline);
    if (this.showLimits) this.drawLimitLines(f, target, align);
    return excessOverTarget(f.silhouette, target.mask, f.maskWidth, f.maskHeight, align, this.why);
  }

  /**
   * The lines stay where they were placed, however the rider or bike moves: placed once per target (again only
   * when the marker is first seen) and redrawn only when a limit changes. Nothing per frame.
   */
  private drawLimitLines(f: TrainingFrame, target: TrainingTarget, align: Alignment): void {
    const byMarker = target.markerCenter !== null && f.markerCenter !== null;
    if (!this.limitAlign || (byMarker && !this.limitAlignByMarker)) {
      this.limitAlign = align;
      this.limitAlignByMarker = byMarker;
      this.limitLinesFor = '';
    }
    const n = f.maskWidth * f.maskHeight;
    const drawnFor = `${this.thresholds.yellowAbove}/${this.thresholds.redAbove}/${n}`;
    if (this.limitLines && this.limitLinesFor === drawnFor) return;
    this.limitLines = { yellow: new Uint8Array(n), red: new Uint8Array(n) };
    this.limitLinesFor = drawnFor;
    const { maskWidth: w, maskHeight: h } = f;
    warpMask(this.targetOutline!, w, h, grownBy(this.limitAlign, this.growFrom, this.thresholds.yellowAbove), this.limitLines.yellow);
    warpMask(this.targetOutline!, w, h, grownBy(this.limitAlign, this.growFrom, this.thresholds.redAbove), this.limitLines.red);
  }
}

/**
 * Upper body: it grows from the middle of the bars line (head up, elbows out), so the part above the
 * line stays above it. Whole silhouette: from its centroid.
 */
export function growthAnchor(target: TrainingTarget): Point {
  if (target.upper && target.upper.centerXPx !== null) {
    return { x: (target.upper.centerXPx * target.maskWidth) / target.cameraWidth, y: target.upper.splitRow };
  }
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (let y = 0; y < target.maskHeight; y++) {
    for (let x = 0; x < target.maskWidth; x++) {
      if (target.mask[y * target.maskWidth + x]) {
        sx += x;
        sy += y;
        count++;
      }
    }
  }
  return count ? { x: sx / count, y: sy / count } : { x: target.maskWidth / 2, y: target.maskHeight / 2 };
}

/**
 * The alignment of the target grown by `share` of its area (0.04 = +4 %) around `anchor`, then
 * mapped by `align`: lengths grow by √(1 + share), so the area grows by exactly that share.
 */
export function grownBy(align: Alignment, anchor: Point, share: number): Alignment {
  const k = Math.sqrt(1 + share);
  return {
    scale: align.scale * k,
    dx: align.dx + align.scale * (1 - k) * anchor.x,
    dy: align.dy + align.scale * (1 - k) * anchor.y,
  };
}
