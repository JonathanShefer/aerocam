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
const YELLOW_LINE = rgba(250, 204, 21, 255);
const RED_LINE = rgba(239, 68, 68, 255);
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
  /** Where yellow and red start, drawn dashed. */
  limits?: { yellow: Mask; red: Mask } | null;
  /** Bars line (row): above it is judged (upper body); below it the legs are left unpainted. */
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
  const limits = training.limits ?? null;
  const { width, height, silhouetteMask, backgroundMask, personMask } = frame;
  const split = training.splitRow;
  const lastPaintedRow = split === null || split === undefined ? height : Math.round(split);
  for (let y = 0; y < height; y++) {
    const insideRows = y >= roi.y0 && y < roi.y1;
    const legs = y > lastPaintedRow;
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
          if (legs) out[i] = CLEAR;
          else if (outline?.[i]) out[i] = OUTLINE;
          // Dashes 6 px on, 4 off, 1 px thick.
          else if (limits && (x + y) % 10 < 6 && limits.red[i]) out[i] = RED_LINE;
          else if (limits && (x + y) % 10 < 6 && limits.yellow[i]) out[i] = YELLOW_LINE;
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
}

