import { describe, expect, it } from 'vitest';
import { paintMasks, rgba } from '../src/ui/maskPainter';
import type { VisionFrame } from '../src/vision/pipeline';
import { emptyMask, fillRect } from './helpers';

const W = 10;
const H = 10;

/** A 10×10 frame whose silhouette fills every pixel. */
function fullSilhouette(): VisionFrame {
  return {
    width: W,
    height: H,
    cameraWidth: W,
    cameraHeight: H,
    roi: { x0: 0, y0: 0, x1: W, y1: H },
    silhouetteMask: fillRect(emptyMask(W, H), W, 0, 0, W, H),
    backgroundMask: null,
    personMask: null,
    silhouettePx: W * H,
  } as unknown as VisionFrame;
}

const painted = (out: Uint32Array) => out.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);

describe('paintMasks', () => {
  it('paints the whole silhouette without a bars line', () => {
    const out = new Uint32Array(W * H);
    paintMasks(fullSilhouette(), 'silhouette', { x0: 0, y0: 0, x1: W, y1: H }, out, { fill: rgba(0, 200, 0, 150), why: null, outline: null });
    expect(painted(out)).toBe(100);
  });

  it('leaves the legs below the bars line unpainted', () => {
    const out = new Uint32Array(W * H);
    paintMasks(fullSilhouette(), 'silhouette', { x0: 0, y0: 0, x1: W, y1: H }, out, {
      fill: rgba(0, 200, 0, 150),
      why: null,
      outline: null,
      splitRow: 3.4, // rows 0..3 painted, 4..9 left clear
    });
    expect(painted(out)).toBe(40);
    expect(out[3 * W]).not.toBe(0);
    expect(out[4 * W]).toBe(0);
  });
});
