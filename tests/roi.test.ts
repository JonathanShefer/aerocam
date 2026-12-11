import { describe, expect, it } from 'vitest';
import { isUsableRoi, pixelRectArea, pointerToVideoUV, rectFromPoints, roiToPixels } from '../src/vision/roi';

describe('roi', () => {
  it('null ROI is the full frame', () => {
    expect(roiToPixels(null, 640, 360)).toEqual({ x0: 0, y0: 0, x1: 640, y1: 360 });
  });

  it('converts a normalized rect to pixels', () => {
    const r = roiToPixels({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, 640, 360);
    expect(r).toEqual({ x0: 160, y0: 180, x1: 480, y1: 270 });
    expect(pixelRectArea(r)).toBe(320 * 90);
  });

  it('clamps rects that stick out of the frame', () => {
    expect(roiToPixels({ x: -0.1, y: 0.9, width: 0.5, height: 0.5 }, 100, 100)).toEqual({ x0: 0, y0: 90, x1: 40, y1: 100 });
  });

  it('builds a rect from a drag in any direction', () => {
    const r = rectFromPoints({ u: 0.8, v: 0.9 }, { u: 0.2, v: 0.1 });
    expect(r.x).toBeCloseTo(0.2);
    expect(r.y).toBeCloseTo(0.1);
    expect(r.width).toBeCloseTo(0.6);
    expect(r.height).toBeCloseTo(0.8);
  });

  it('rejects tiny accidental rects', () => {
    expect(isUsableRoi({ x: 0, y: 0, width: 0.01, height: 0.5 })).toBe(false);
    expect(isUsableRoi({ x: 0, y: 0, width: 0.2, height: 0.2 })).toBe(true);
  });

  it('maps pointer to raw video coords, flipping x when mirrored', () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(pointerToVideoUV(200, 100, box, false)).toEqual({ u: 0.25, v: 0.25 });
    expect(pointerToVideoUV(200, 100, box, true)).toEqual({ u: 0.75, v: 0.25 });
  });
});

import { roiBigEnough, MIN_ROI_AREA } from '../src/vision/roi';
describe('roiBigEnough', () => {
  it('refuses an area too small to hold rider and bike', () => {
    // The box found in the user's settings on 2026-12-11: 25 % × 18 % of the frame.
    expect(roiBigEnough({ x: 0.36, y: 0.815, width: 0.249, height: 0.185 })).toBe(false);
  });
  it('keeps a box around rider and bike', () => {
    expect(roiBigEnough({ x: 0.25, y: 0.05, width: 0.5, height: 0.9 })).toBe(true);
    expect(MIN_ROI_AREA).toBeGreaterThan(0.05);
  });
});
