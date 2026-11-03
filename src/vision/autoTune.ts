import { estimateExposureShift, type BackgroundPlate } from './backgroundModel';
import type { LabImage } from './colorSpace';
import { countForeground, type Mask } from './maskOps';
import { dilate } from './morphology';
import type { PixelRect } from './roi';
import { cleanBackgroundMask, type SegmentationBuffers, type SegmentationParams } from './segmentFrame';

/**
 * Automatic tuning of the background-difference mask from the image itself.
 *
 * 1. Empty scene (right after the clean plate): measure how far empty-scene pixels
 *    drift from the plate (sensor noise, flicker). The minimum color distance is set
 *    just above that, so the empty background never lights up.
 * 2. Rider present: the AI person mask is a reference. Each candidate (lightness
 *    weight × floor) is scored by how much of the rider it catches minus how much it
 *    flags far away from the rider (wall, floor) and as a halo around the head and
 *    shoulders (shadow on the wall, flicker), where no bike part can be. Best wins.
 */

/** Lightness weights tried (lower ignores shadows more). */
export const CANDIDATE_LIGHTNESS_WEIGHTS: readonly number[] = [0.25, 0.4, 0.6, 0.8];
/** Each weight is also tried with its floor raised this much (a noisier room than the empty check showed). */
export const CANDIDATE_FLOOR_FACTORS: readonly number[] = [1, 1.35];
/** Penalty per unit of halo area (relative to rider area): background lit up next to the head and shoulders. */
export const HALO_PENALTY = 1;
/** The halo is looked for in the top share of the person's box (head and shoulders; the bike sits lower). */
export const HALO_TOP_SHARE = 0.35;
/** Mask pixels this close to the AI person mask (share of the frame width) are edges, not halo. */
export const HALO_MARGIN_SHARE = 0.02;
/** Share of empty-scene pixels that must stay below the floor. */
export const EMPTY_SCENE_PERCENTILE = 0.999;
/** Safety margin above the measured empty-scene distance. */
export const FLOOR_MARGIN = 1.15;
/** Penalty per unit of false-positive area (relative to rider area). */
export const FALSE_POSITIVE_PENALTY = 4;

export const MIN_FLOOR = 3;
export const MAX_FLOOR = 40;

export interface TuningCandidate {
  lightnessWeight: number;
  minColorDistance: number;
}

export class DistanceHistogram {
  private readonly bins: Uint32Array;
  private total = 0;

  constructor(
    readonly maxDistance = 80,
    readonly binWidth = 0.1,
  ) {
    this.bins = new Uint32Array(Math.ceil(maxDistance / binWidth));
  }

  get count(): number {
    return this.total;
  }

  add(distance: number): void {
    const i = Math.min(this.bins.length - 1, Math.floor(distance / this.binWidth));
    this.bins[i]!++;
    this.total++;
  }

  /** Upper edge of the bin where the cumulative share reaches p (conservative). */
  percentile(p: number): number {
    if (this.total === 0) return 0;
    const target = p * this.total;
    let acc = 0;
    for (let i = 0; i < this.bins.length; i++) {
      acc += this.bins[i]!;
      if (acc >= target) return (i + 1) * this.binWidth;
    }
    return this.maxDistance;
  }
}

/** Stage 1: collects empty-scene distances for every candidate weight. */
export class EmptySceneCalibrator {
  private readonly histograms: DistanceHistogram[];
  private frames = 0;

  constructor(
    readonly weights: readonly number[] = CANDIDATE_LIGHTNESS_WEIGHTS,
    private readonly sampleStep = 2,
  ) {
    this.histograms = weights.map(() => new DistanceHistogram());
  }

  get frameCount(): number {
    return this.frames;
  }

  addFrame(lab: LabImage, plate: BackgroundPlate, roi: PixelRect): void {
    const shift = estimateExposureShift(lab, plate, roi);
    const w = plate.width;
    const weights2 = this.weights.map((wt) => wt * wt);
    for (let y = roi.y0; y < roi.y1; y += this.sampleStep) {
      for (let x = roi.x0; x < roi.x1; x += this.sampleStep) {
        const i = y * w + x;
        const dL = lab.L[i]! - plate.L[i]! - shift;
        const da = lab.a[i]! - plate.a[i]!;
        const db = lab.b[i]! - plate.b[i]!;
        const dL2 = dL * dL;
        const dAB2 = da * da + db * db;
        for (let k = 0; k < weights2.length; k++) this.histograms[k]!.add(Math.sqrt(weights2[k]! * dL2 + dAB2));
      }
    }
    this.frames++;
  }

  /** Minimum color distance per candidate weight (same order as `weights`). */
  floors(): number[] {
    return this.histograms.map((h) =>
      Math.min(MAX_FLOOR, Math.max(MIN_FLOOR, h.percentile(EMPTY_SCENE_PERCENTILE) * FLOOR_MARGIN)),
    );
  }

  /** Every weight with its measured floor, then the same weights with raised floors. */
  candidates(factors: readonly number[] = [1]): TuningCandidate[] {
    const floors = this.floors();
    return factors.flatMap((f) =>
      this.weights.map((lightnessWeight, k) => ({ lightnessWeight, minColorDistance: Math.min(MAX_FLOOR, floors[k]! * f) })),
    );
  }
}

/**
 * Where the rider and bike can be: the person's box widened sideways (handlebars,
 * wheels) and extended down to the bottom of the frame (bike, legs). Anything flagged
 * outside it is background lighting up. Null if no person is visible.
 */
export function riderZone(person: Mask, width: number, height: number, minPixels = 1): PixelRect | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!person[row + x]) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count < minPixels) return null;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  return {
    x0: Math.max(0, Math.floor(x0 - 0.6 * bw)),
    y0: Math.max(0, Math.floor(y0 - 0.15 * bh)),
    x1: Math.min(width, Math.ceil(x1 + 1 + 0.6 * bw)),
    y1: height,
  };
}

export interface MaskScore {
  /** Share of the person mask the background mask also caught (0..1). */
  recall: number;
  /** Foreground outside the rider zone, relative to the person's area. */
  falsePositive: number;
  /** Foreground inside the zone but beside the head and shoulders, relative to the person's area. */
  halo?: number;
}

/** Where a halo is looked for: rows above `maxRow` and not `near` the person. */
export interface HaloArea {
  near: Mask;
  maxRow: number;
}

export function scoreBackgroundMask(
  background: Mask,
  person: Mask,
  zone: PixelRect,
  width: number,
  height: number,
  halo: HaloArea | null = null,
): MaskScore {
  let personPx = 0;
  let caught = 0;
  let outside = 0;
  let haloPx = 0;
  for (let y = 0; y < height; y++) {
    const inRows = y >= zone.y0 && y < zone.y1;
    const haloRow = halo !== null && y < halo.maxRow;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (person[i]) {
        personPx++;
        if (background[i]) caught++;
      } else if (background[i]) {
        if (!inRows || x < zone.x0 || x >= zone.x1) outside++;
        else if (haloRow && !halo.near[i]) haloPx++;
      }
    }
  }
  if (personPx === 0) return { recall: 0, falsePositive: 0, halo: 0 };
  return { recall: caught / personPx, falsePositive: outside / personPx, halo: haloPx / personPx };
}

export function candidateScore(score: MaskScore): number {
  return score.recall - FALSE_POSITIVE_PENALTY * score.falsePositive - HALO_PENALTY * (score.halo ?? 0);
}

/** Head-and-shoulders band of the person's box, and the person mask grown by the edge margin. */
export function haloArea(person: Mask, width: number, height: number, near: Mask, tmp: Mask): HaloArea | null {
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!person[row + x]) continue;
      if (top < 0) top = y;
      bottom = y;
      break;
    }
  }
  if (top < 0) return null;
  dilate(person, near, width, height, Math.max(1, Math.round(HALO_MARGIN_SHARE * width)), tmp);
  return { near, maxRow: top + HALO_TOP_SHARE * (bottom - top + 1) };
}

/** Highest score wins; ties go to the earlier (lower-weight, more shadow-proof) candidate. */
export function pickBestCandidate(results: ReadonlyArray<{ candidate: TuningCandidate; score: MaskScore }>): TuningCandidate | null {
  let best: TuningCandidate | null = null;
  let bestScore = -Infinity;
  for (const { candidate, score } of results) {
    const s = candidateScore(score);
    if (s > bestScore + 1e-9) {
      bestScore = s;
      best = candidate;
    }
  }
  return best;
}

export type TuningPhase = 'idle' | 'checking-empty' | 'waiting-for-rider' | 'tuning' | 'tuned';

export interface TuningState {
  phase: TuningPhase;
  /** 0..1 within the current phase. */
  progress: number;
  /** Best candidate so far (stage 1 floor, then the stage 2 winner). */
  result: TuningCandidate | null;
}

/** Empty frames measured after the clean plate. */
export const EMPTY_CHECK_FRAMES = 15;
/** Consecutive frames with a visible rider before tuning starts. */
export const RIDER_PRESENT_FRAMES = 15;
/** The AI person mask must cover this share of the frame to count as "rider present". */
export const MIN_PERSON_COVERAGE = 0.02;
/** Each candidate is scored on this many rider frames. */
export const TUNING_ROUNDS = 8;
/** Weight applied right after the empty-scene check, before the rider is seen. */
export const INITIAL_LIGHTNESS_WEIGHT = 0.4;

interface ScoreSum {
  recall: number;
  falsePositive: number;
  halo: number;
  frames: number;
}

/**
 * Two-stage tuning state machine: idle → checking-empty → waiting-for-rider → tuning → tuned.
 * Each finished stage leaves a result to pick up with takeResult().
 */
export class AutoTuner {
  private phase: TuningPhase = 'idle';
  private calibrator: EmptySceneCalibrator | null = null;
  private candidates: TuningCandidate[] = [];
  private result: TuningCandidate | null = null;
  private pending: TuningCandidate | null = null;
  private riderFrames = 0;
  private scored = 0;
  private sums: ScoreSum[] = [];

  constructor(
    readonly weights: readonly number[] = CANDIDATE_LIGHTNESS_WEIGHTS,
    readonly emptyFrames = EMPTY_CHECK_FRAMES,
    readonly riderFramesNeeded = RIDER_PRESENT_FRAMES,
    readonly rounds = TUNING_ROUNDS,
    readonly floorFactors: readonly number[] = CANDIDATE_FLOOR_FACTORS,
  ) {}

  state(): TuningState {
    let progress = 1;
    if (this.phase === 'idle') progress = 0;
    else if (this.phase === 'checking-empty') progress = (this.calibrator?.frameCount ?? 0) / this.emptyFrames;
    else if (this.phase === 'waiting-for-rider') progress = this.riderFrames / this.riderFramesNeeded;
    else if (this.phase === 'tuning') progress = this.scored / (this.rounds * this.candidates.length);
    return { phase: this.phase, progress, result: this.result };
  }

  /** The empty scene must stay empty (no segmentation) while this is true. */
  get checkingEmptyScene(): boolean {
    return this.phase === 'checking-empty';
  }

  /** Wants rider frames (waiting for the rider or scoring candidates). */
  get wantsRiderFrames(): boolean {
    return this.phase === 'waiting-for-rider' || this.phase === 'tuning';
  }

  /** Right after a new clean plate: start measuring the empty scene. */
  start(): void {
    this.reset();
    this.phase = 'checking-empty';
    this.calibrator = new EmptySceneCalibrator(this.weights);
  }

  /** Forget everything (new plate requested, plate cleared, resolution changed). */
  reset(): void {
    this.phase = 'idle';
    this.calibrator = null;
    this.candidates = [];
    this.result = null;
    this.pending = null;
    this.riderFrames = 0;
  }

  /** Score again with the rider on the bike; re-offers the last result right away. Needs stage 1 done. */
  retune(): void {
    if (this.candidates.length === 0) return;
    this.pending = this.result;
    this.waitForRider();
  }

  /** A newly finished result, once. */
  takeResult(): TuningCandidate | null {
    const r = this.pending;
    this.pending = null;
    return r;
  }

  addEmptyFrame(lab: LabImage, plate: BackgroundPlate, roi: PixelRect): void {
    if (this.phase !== 'checking-empty' || !this.calibrator) return;
    this.calibrator.addFrame(lab, plate, roi);
    if (this.calibrator.frameCount < this.emptyFrames) return;
    this.candidates = this.calibrator.candidates(this.floorFactors);
    this.calibrator = null;
    const initial = this.candidates.find((c) => c.lightnessWeight === INITIAL_LIGHTNESS_WEIGHT) ?? this.candidates[0] ?? null;
    this.setResult(initial);
    this.waitForRider();
  }

  /**
   * One live frame. `person` null = no AI mask available, so tuning ends after stage 1.
   * Uses `buf.background` as scratch: call before the frame's real segmentation.
   */
  addRiderFrame(
    lab: LabImage,
    plate: BackgroundPlate,
    person: Mask | null,
    params: SegmentationParams,
    roi: PixelRect,
    buf: SegmentationBuffers,
  ): void {
    if (!this.wantsRiderFrames) return;
    if (person === null) {
      this.phase = 'tuned';
      return;
    }
    const { width, height } = buf;
    const present = countForeground(person) >= MIN_PERSON_COVERAGE * width * height;
    if (this.phase === 'waiting-for-rider') {
      this.riderFrames = present ? this.riderFrames + 1 : 0;
      if (this.riderFrames >= this.riderFramesNeeded) {
        this.phase = 'tuning';
        this.scored = 0;
        this.sums = this.candidates.map(() => ({ recall: 0, falsePositive: 0, halo: 0, frames: 0 }));
      }
      return;
    }

    const zone = present ? riderZone(person, width, height) : null;
    if (!zone) return; // rider stepped away: wait for the next frame
    const k = this.scored % this.candidates.length;
    const candidate = this.candidates[k]!;
    cleanBackgroundMask(lab, plate, { ...params, ...candidate }, roi, buf);
    const halo = haloArea(person, width, height, buf.guard, buf.tmpA);
    const score = scoreBackgroundMask(buf.background, person, zone, width, height, halo);
    const sum = this.sums[k]!;
    sum.recall += score.recall;
    sum.falsePositive += score.falsePositive;
    sum.halo += score.halo ?? 0;
    sum.frames++;
    this.scored++;
    if (this.scored < this.rounds * this.candidates.length) return;

    const results = this.candidates.map((candidate, i) => {
      const s = this.sums[i]!;
      return { candidate, score: { recall: s.recall / s.frames, falsePositive: s.falsePositive / s.frames, halo: s.halo / s.frames } };
    });
    this.setResult(pickBestCandidate(results));
    this.phase = 'tuned';
  }

  private waitForRider(): void {
    this.phase = 'waiting-for-rider';
    this.riderFrames = 0;
  }

  private setResult(candidate: TuningCandidate | null): void {
    if (!candidate) return;
    this.result = candidate;
    this.pending = candidate;
  }
}
