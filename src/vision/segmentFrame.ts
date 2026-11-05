import { backgroundDifferenceMask, type BackgroundDiffParams, type BackgroundPlate } from './backgroundModel';
import { createLabImage, type LabImage } from './colorSpace';
import { fillSmallHoles, keepLargestComponent } from './connectedComponents';
import { clearOutsideRect, countForeground, unionInto, type Mask } from './maskOps';
import { closeMask, erode, openMask } from './morphology';
import type { PixelRect } from './roi';

export interface SegmentationParams extends BackgroundDiffParams {
  /** Morphological open/close radius in processing pixels. */
  cleanupRadius: number;
  /** Enclosed holes up to this fraction of the frame are filled. */
  maxHoleFraction: number;
  /**
   * The AI mask is coarse: this close to its edge (pixels) only colour decides, so the silhouette
   * gets the sharp edge. Deeper in, the AI fills what colour misses (kit that matches the background).
   */
  personInsetPx?: number;
}

/** Preallocated per-resolution buffers so per-frame work allocates nothing. */
export class SegmentationBuffers {
  readonly lab: LabImage;
  readonly background: Mask;
  readonly person: Mask;
  readonly silhouette: Mask;
  readonly tmpA: Mask;
  readonly tmpB: Mask;
  /** Dilated silhouette: pixels the slow background update must not touch. */
  readonly guard: Mask;
  readonly visited: Uint8Array;
  readonly queue: Int32Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    const n = width * height;
    this.lab = createLabImage(n);
    this.background = new Uint8Array(n);
    this.person = new Uint8Array(n);
    this.silhouette = new Uint8Array(n);
    this.tmpA = new Uint8Array(n);
    this.tmpB = new Uint8Array(n);
    this.guard = new Uint8Array(n);
    this.visited = new Uint8Array(n);
    this.queue = new Int32Array(n);
  }
}

export interface SegmentationOutput {
  /** Background-difference mask after cleanup, or null without a plate. */
  backgroundMask: Mask | null;
  /** Person mask clipped to the ROI, or null when unavailable. */
  personMask: Mask | null;
  /** Union of both: the rider + bike silhouette. */
  silhouetteMask: Mask;
  silhouettePx: number;
  /** Lightness shift vs. the plate that was compensated (Lab L units). */
  exposureShift: number;
}

/**
 * Background difference after cleanup (open/close, largest blob, small holes filled), written to
 * `buf.background`. Returns the exposure shift that was removed.
 */
export function cleanBackgroundMask(
  lab: LabImage,
  plate: BackgroundPlate,
  params: SegmentationParams,
  roi: PixelRect,
  buf: SegmentationBuffers,
): number {
  const { width, height } = buf;
  const maxHole = Math.round(params.maxHoleFraction * width * height);
  const r = Math.round(params.cleanupRadius);
  const background = buf.background;
  const exposureShift = backgroundDifferenceMask(lab, plate, params, roi, background);
  openMask(background, width, height, r, buf.tmpA, buf.tmpB);
  closeMask(background, width, height, r, buf.tmpA, buf.tmpB);
  keepLargestComponent(background, width, height, buf.visited, buf.queue);
  fillSmallHoles(background, width, height, maxHole, buf.visited, buf.queue);
  return exposureShift;
}

/**
 * capture → segment: background difference (cleaned, largest blob) ∪ person mask, inside the ROI.
 * `lab` is the frame in Lab (needed only with a plate); `personMask` is already at buffer size.
 */
export function segmentFrame(
  lab: LabImage | null,
  plate: BackgroundPlate | null,
  personMask: Mask | null,
  params: SegmentationParams,
  roi: PixelRect,
  buf: SegmentationBuffers,
): SegmentationOutput {
  const { width, height } = buf;
  const maxHole = Math.round(params.maxHoleFraction * width * height);
  let exposureShift = 0;
  let background: Mask | null = null;

  if (lab !== null && plate !== null && plate.width === width && plate.height === height) {
    background = buf.background;
    exposureShift = cleanBackgroundMask(lab, plate, params, roi, buf);
  }

  let person: Mask | null = null;
  if (personMask !== null) {
    person = buf.person;
    if (person !== personMask) person.set(personMask);
    clearOutsideRect(person, width, height, roi);
  }

  const silhouette = buf.silhouette;
  if (background && person) {
    const inset = Math.round(params.personInsetPx ?? 0);
    if (inset > 0) erode(person, buf.tmpA, width, height, inset, buf.tmpB);
    unionInto(background, inset > 0 ? buf.tmpA : person, silhouette);
    fillSmallHoles(silhouette, width, height, maxHole, buf.visited, buf.queue);
  } else if (background) {
    silhouette.set(background);
  } else if (person) {
    silhouette.set(person);
  } else {
    silhouette.fill(0);
  }

  return {
    backgroundMask: background,
    personMask: person,
    silhouetteMask: silhouette,
    silhouettePx: countForeground(silhouette),
    exposureShift,
  };
}
