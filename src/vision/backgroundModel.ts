import type { LabImage } from './colorSpace';
import type { Mask } from './maskOps';
import type { PixelRect } from './roi';

/**
 * Clean plate of the empty scene: per-pixel mean Lab color plus per-pixel noise
 * (variance across the captured frames) so the threshold adapts to noisy pixels.
 */
export interface BackgroundPlate {
  width: number;
  height: number;
  L: Float32Array;
  a: Float32Array;
  b: Float32Array;
  /** Variance of L across capture frames. */
  varL: Float32Array;
  /** Variance of a plus variance of b. */
  varAB: Float32Array;
  frameCount: number;
}

export class BackgroundPlateBuilder {
  private readonly sum: Float64Array[];
  private readonly sumSq: Float64Array[];
  private frames = 0;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    const n = width * height;
    this.sum = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    this.sumSq = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  }

  get frameCount(): number {
    return this.frames;
  }

  addFrame(lab: LabImage): void {
    const channels = [lab.L, lab.a, lab.b];
    for (let c = 0; c < 3; c++) {
      const src = channels[c]!;
      const s = this.sum[c]!;
      const sq = this.sumSq[c]!;
      for (let i = 0; i < src.length; i++) {
        const v = src[i]!;
        s[i]! += v;
        sq[i]! += v * v;
      }
    }
    this.frames++;
  }

  build(): BackgroundPlate {
    if (this.frames === 0) throw new Error('No frames captured for the background');
    const n = this.width * this.height;
    const mean = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const variance = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let c = 0; c < 3; c++) {
      const s = this.sum[c]!;
      const sq = this.sumSq[c]!;
      for (let i = 0; i < n; i++) {
        const m = s[i]! / this.frames;
        mean[c]![i] = m;
        variance[c]![i] = Math.max(0, sq[i]! / this.frames - m * m);
      }
    }
    const varAB = new Float32Array(n);
    for (let i = 0; i < n; i++) varAB[i] = variance[1]![i]! + variance[2]![i]!;
    return {
      width: this.width,
      height: this.height,
      L: mean[0]!,
      a: mean[1]!,
      b: mean[2]!,
      varL: variance[0]!,
      varAB,
      frameCount: this.frames,
    };
  }
}

/** The plate inside a box of the frame, as its own smaller plate. */
export function cropPlate(plate: BackgroundPlate, box: PixelRect): BackgroundPlate {
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  const crop = (src: Float32Array) => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const from = (box.y0 + y) * plate.width + box.x0;
      out.set(src.subarray(from, from + width), y * width);
    }
    return out;
  };
  return {
    width,
    height,
    L: crop(plate.L),
    a: crop(plate.a),
    b: crop(plate.b),
    varL: crop(plate.varL),
    varAB: crop(plate.varAB),
    frameCount: plate.frameCount,
  };
}

export interface BackgroundDiffParams {
  /** Threshold in multiples of each pixel's own noise. */
  sensitivity: number;
  /** Lab distance below which a pixel is always background. */
  minColorDistance: number;
  /** Weight of lightness vs. color (lower = shadows and exposure shifts matter less). */
  lightnessWeight: number;
  /** Judge the exposure only this close to the image edge, for a crop the rider mostly fills. */
  exposureRingPx?: number;
}

const SHIFT_MIN = -60;
const SHIFT_BIN = 0.5;
const SHIFT_BINS = 240;
const SHIFT_SAMPLE_STEP = 4;

/**
 * Global lightness change vs. the plate (camera auto-exposure reacting to the rider):
 * median of L − L_plate over the region. The rider covers less than half the frame,
 * so the median follows the background.
 */
export function estimateExposureShift(lab: LabImage, plate: BackgroundPlate, roi: PixelRect, ringPx = 0): number {
  return medianShift(lab.L, plate.L, plate, roi, ringPx);
}

/** Median of live − plate for one channel, over the region (or only its edge ring), leaving out `skip`. */
function medianShift(
  live: Float32Array,
  saved: Float32Array,
  plate: BackgroundPlate,
  roi: PixelRect,
  ringPx: number,
  skip: Mask | null = null,
): number {
  const hist = new Uint32Array(SHIFT_BINS);
  let total = 0;
  const w = plate.width;
  const h = plate.height;
  for (let y = roi.y0; y < roi.y1; y += SHIFT_SAMPLE_STEP) {
    const edgeRow = y < ringPx || y >= h - ringPx;
    for (let x = roi.x0; x < roi.x1; x += SHIFT_SAMPLE_STEP) {
      if (ringPx > 0 && !edgeRow && x >= ringPx && x < w - ringPx) continue;
      const i = y * w + x;
      if (skip?.[i]) continue;
      const bin = Math.floor((live[i]! - saved[i]! - SHIFT_MIN) / SHIFT_BIN);
      hist[bin < 0 ? 0 : bin >= SHIFT_BINS ? SHIFT_BINS - 1 : bin]!++;
      total++;
    }
  }
  if (total === 0) return 0;
  const half = total / 2;
  let acc = 0;
  for (let bin = 0; bin < SHIFT_BINS; bin++) {
    acc += hist[bin]!;
    if (acc >= half) return SHIFT_MIN + (bin + 0.5) * SHIFT_BIN;
  }
  return 0;
}

/** Only background pixels this close to the plate (share of their own threshold) follow slow light changes. */
export const ADAPT_SHARE = 0.6;
/** Time constant of the slow plate update: light that changes over a minute or more is followed. */
export const ADAPT_TIME_MS = 30_000;

/**
 * Slow, selective plate update for long sessions (daylight moving across the room): pixels outside
 * `guard` (the dilated silhouette) that are clearly background move `rate` of the way to this frame.
 * Pixels near or above their threshold are never touched, so the rider and bike cannot fade into
 * the plate. The global exposure shift stays out of the plate (it is compensated per frame).
 * Returns how many pixels were updated.
 */
export function adaptPlate(
  plate: BackgroundPlate,
  lab: LabImage,
  params: BackgroundDiffParams,
  shift: number,
  guard: Mask,
  roi: PixelRect,
  rate: number,
): number {
  if (!(rate > 0)) return 0;
  const r = Math.min(1, rate);
  const wL = params.lightnessWeight;
  const wL2 = wL * wL;
  const k2 = params.sensitivity * params.sensitivity;
  const min2 = params.minColorDistance * params.minColorDistance;
  const share2 = ADAPT_SHARE * ADAPT_SHARE;
  const w = plate.width;
  let updated = 0;
  for (let y = roi.y0; y < roi.y1; y++) {
    for (let x = roi.x0; x < roi.x1; x++) {
      const i = y * w + x;
      if (guard[i]) continue;
      const L = lab.L[i]! - shift;
      const dL = (L - plate.L[i]!) * wL;
      const da = lab.a[i]! - plate.a[i]!;
      const db = lab.b[i]! - plate.b[i]!;
      const noise2 = k2 * (wL2 * plate.varL[i]! + plate.varAB[i]!);
      if (dL * dL + da * da + db * db >= share2 * (noise2 > min2 ? noise2 : min2)) continue;
      plate.L[i]! += r * (L - plate.L[i]!);
      plate.a[i]! += r * da;
      plate.b[i]! += r * db;
      updated++;
    }
  }
  return updated;
}

/**
 * Pixels that differ from the plate by more than max(minColorDistance, sensitivity × noise).
 * Only pixels inside `roi` can be foreground. Returns the exposure shift that was removed.
 */
export function backgroundDifferenceMask(
  lab: LabImage,
  plate: BackgroundPlate,
  params: BackgroundDiffParams,
  roi: PixelRect,
  out: Mask,
  person: Mask | null = null,
): number {
  out.fill(0);
  const ring = params.exposureRingPx ?? 0;
  // The light is judged on the whole picture without the person: `roi` may be mostly rider.
  // A webcam moves its white balance too when someone walks in, not only its exposure.
  const all: PixelRect = { x0: 0, y0: 0, x1: plate.width, y1: plate.height };
  const shift = medianShift(lab.L, plate.L, plate, all, ring, person);
  const shiftA = medianShift(lab.a, plate.a, plate, all, ring, person);
  const shiftB = medianShift(lab.b, plate.b, plate, all, ring, person);
  const wL = params.lightnessWeight;
  const wL2 = wL * wL;
  const k2 = params.sensitivity * params.sensitivity;
  const min2 = params.minColorDistance * params.minColorDistance;
  const w = plate.width;
  for (let y = roi.y0; y < roi.y1; y++) {
    for (let x = roi.x0; x < roi.x1; x++) {
      const i = y * w + x;
      const dL = (lab.L[i]! - plate.L[i]! - shift) * wL;
      const da = lab.a[i]! - plate.a[i]! - shiftA;
      const db = lab.b[i]! - plate.b[i]! - shiftB;
      const dist2 = dL * dL + da * da + db * db;
      const noise2 = k2 * (wL2 * plate.varL[i]! + plate.varAB[i]!);
      out[i] = dist2 > (noise2 > min2 ? noise2 : min2) ? 1 : 0;
    }
  }
  return shift;
}
