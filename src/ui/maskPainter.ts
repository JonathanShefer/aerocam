import type { MaskView } from '../settings/settings';
import type { VisionFrame } from '../vision/pipeline';
import type { PixelRect } from '../vision/roi';

/** RGBA → one 32-bit pixel for a Uint32Array view of ImageData (little-endian: ABGR). */
function rgba(r: number, g: number, b: number, a: number): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

const SILHOUETTE = rgba(52, 211, 153, 150);
const BACKGROUND_ONLY = rgba(56, 189, 248, 160);
const PERSON_ONLY = rgba(232, 121, 249, 160);
const OUTSIDE_ROI = rgba(0, 0, 0, 120);
const CLEAR = 0;

/** 'roi-only' dims outside the ROI and shows no mask (mask hidden while editing the ROI). */
export type PaintView = MaskView | 'roi-only';

/** Fill `out` (width×height pixels) with the chosen mask view, dimming outside the ROI. */
export function paintMasks(frame: VisionFrame, view: PaintView, roi: PixelRect, out: Uint32Array): void {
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
          out[i] = silhouetteMask[i] ? SILHOUETTE : CLEAR;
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
