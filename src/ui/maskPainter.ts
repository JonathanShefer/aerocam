import type { MaskView } from '../settings/settings';
import type { Mask } from '../vision/maskOps';
import type { VisionFrame } from '../vision/pipeline';
import type { PixelRect } from '../vision/roi';

/** RGBA → one 32-bit pixel for a Uint32Array view of ImageData (little-endian: ABGR). */
export function rgba(r: number, g: number, b: number, a: number): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

const SILHOUETTE = rgba(52, 211, 153, 150);
/** Silhouette without a target: neutral, so green keeps meaning "on target". */
const NEUTRAL = rgba(186, 198, 214, 120);
const WHY = rgba(220, 20, 40, 235);
const OUTLINE = rgba(255, 255, 255, 230);
const SPLIT = rgba(165, 180, 252, 200);
const BACKGROUND_ONLY = rgba(56, 189, 248, 160);
const PERSON_ONLY = rgba(232, 121, 249, 160);
const OUTSIDE_ROI = rgba(0, 0, 0, 120);
const CLEAR = 0;

/** 'roi-only' dims outside the ROI and shows no mask (mask hidden while editing the ROI). */
export type PaintView = MaskView | 'roi-only';

/** Training layer for the silhouette view: zone fill, "why" pixels and the target outline. */
export interface TrainingPaint {
  /** Zone color (from rgba()); null = no target, neutral fill. */
  fill: number | null;
  why: Mask | null;
  outline: Mask | null;
  /** Bars line: above it is judged (upper body), below it the legs are ignored. */
  splitRow?: number | null;
}

const NO_TRAINING: TrainingPaint = { fill: null, why: null, outline: null };

/** Fill `out` (width×height pixels) with the chosen mask view, dimming outside the ROI. */
export function paintMasks(
  frame: VisionFrame,
  view: PaintView,
  roi: PixelRect,
  out: Uint32Array,
  training: TrainingPaint = NO_TRAINING,
): void {
  const fill = training.fill ?? NEUTRAL;
  const { why, outline } = training;
  const { width, height, silhouetteMask, backgroundMask, personMask } = frame;
  for (let y = 0; y < height; y++) {
    const insideRows = y >= roi.y0 && y < roi.y1;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!insideRows || x < roi.x0 || x >= roi.x1) {
        out[i] = OUTSIDE_ROI;
        continue;
      }
      switch (view) {
        case 'roi-only':
          out[i] = CLEAR;
          break;
        case 'silhouette':
          if (outline?.[i]) out[i] = OUTLINE;
          else if (why?.[i]) out[i] = WHY;
          else out[i] = silhouetteMask[i] ? fill : CLEAR;
          break;
        case 'background':
          out[i] = backgroundMask?.[i] ? BACKGROUND_ONLY : CLEAR;
          break;
        case 'person':
          out[i] = personMask?.[i] ? PERSON_ONLY : CLEAR;
          break;
        case 'debug': {
          const bg = backgroundMask?.[i] ?? 0;
          const person = personMask?.[i] ?? 0;
          out[i] = bg && person ? SILHOUETTE : bg ? BACKGROUND_ONLY : person ? PERSON_ONLY : CLEAR;
          break;
        }
      }
    }
  }
  const split = training.splitRow;
  if (split !== null && split !== undefined && view === 'silhouette') {
    const y = Math.round(split);
    if (y >= 0 && y < height) for (let x = 0; x < width; x += 1) if (x % 12 < 6) out[y * width + x] = SPLIT;
  }
}
