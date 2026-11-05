import { backgroundDifferenceMask, type BackgroundDiffParams, type BackgroundPlate } from './backgroundModel';
import { createLabImage, type LabImage } from './colorSpace';
import { fillSmallHoles, keepLargestComponent } from './connectedComponents';
import { clearOutsideRect, countForeground, unionInto, type Mask } from './maskOps';
import { closeMask, openMask } from './morphology';
import { riderZone } from './riderBox';
import type { PixelRect } from './roi';

/**
 * Colour found this much more than the rider beside the rider: that is the room, not a bike. The light
 * changed since the empty-room picture, so colour is left out and the AI mask alone stands.
 */
export const MAX_COLOUR_BESIDE_RIDER = 0.8;
/** Colour counts from this share of the way down from the top of the rider's head to the frame's bottom. */
export const COLOUR_START_SHARE = 0.2;

function firstRow(mask: Mask, width: number, height: number): number {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (mask[y * width + x]) return y;
  }
  return 0;
}

export interface SegmentationParams extends BackgroundDiffParams {
  /** Morphological open/close radius in processing pixels. */
  cleanupRadius: number;
  /** Enclosed holes up to this fraction of the frame are filled. */
  maxHoleFraction: number;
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
  /** Colour was left out of this frame: the room no longer matches the empty-room picture. */
  colourIgnored: boolean;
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
  person: Mask | null = null,
): number {
  const { width, height } = buf;
  const maxHole = Math.round(params.maxHoleFraction * width * height);
  const r = Math.round(params.cleanupRadius);
  const background = buf.background;
  const exposureShift = backgroundDifferenceMask(lab, plate, params, roi, background, person);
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

  let person: Mask | null = null;
  if (personMask !== null) {
    person = buf.person;
    if (person !== personMask) person.set(personMask);
    clearOutsideRect(person, width, height, roi);
  }

  if (lab !== null && plate !== null && plate.width === width && plate.height === height) {
    background = buf.background;
    // With a person in view, the bike can only be around and below them: nothing else in the room counts.
    const zone = person ? riderZone(person, width, height) : null;
    const top = person ? firstRow(person, width, height) : 0;
    const area = zone
      ? {
          x0: Math.max(zone.x0, roi.x0),
          // The bike is never above the rider's face: colour up there is shadow or the room.
          y0: Math.max(top + Math.round(COLOUR_START_SHARE * (height - top)), roi.y0),
          x1: Math.min(zone.x1, roi.x1),
          y1: Math.min(zone.y1, roi.y1),
        }
      : roi;
    exposureShift = cleanBackgroundMask(lab, plate, params, area, buf, person);
  }

  let colourIgnored = false;
  if (background && person) {
    let personPx = 0;
    let beside = 0;
    for (let i = 0; i < person.length; i++) {
      personPx += person[i]!;
      beside += background[i]! & (person[i]! ^ 1);
    }
    colourIgnored = personPx > 0 && beside > MAX_COLOUR_BESIDE_RIDER * personPx;
  }

  const silhouette = buf.silhouette;
  if (colourIgnored && person) {
    silhouette.set(person);
    fillSmallHoles(silhouette, width, height, maxHole, buf.visited, buf.queue);
  } else if (background && person) {
    // The AI mask is the person, whole: hair and beard stay even where colour sees nothing.
    // Colour only adds what touches them: the bike.
    unionInto(background, person, silhouette);
    keepLargestComponent(silhouette, width, height, buf.visited, buf.queue);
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
    colourIgnored,
  };
}
