import { describe, expect, it } from 'vitest';
import { cropPlate, estimateExposureShift, BackgroundPlateBuilder } from '../src/vision/backgroundModel';
import { createLabImage } from '../src/vision/colorSpace';
import { BOX_MARGIN_SHARE, confidenceBounds, coversFrame, maskBounds, nextRiderBox } from '../src/vision/riderBox';

const W = 1280;
const H = 720;
const margin = Math.round(BOX_MARGIN_SHARE * W);

describe('maskBounds', () => {
  it('finds the rect of the set pixels, moved by the offset', () => {
    const m = new Uint8Array(10 * 6);
    m[2 * 10 + 3] = 1;
    m[4 * 10 + 7] = 1;
    expect(maskBounds(m, 10, 6, 100, 200)).toEqual({ x0: 103, y0: 202, x1: 108, y1: 205 });
  });

  it('is null for an empty mask', () => {
    expect(maskBounds(new Uint8Array(12), 4, 3)).toBeNull();
  });
});

describe('confidenceBounds', () => {
  it('maps the model cells above the threshold to frame pixels', () => {
    const c = new Float32Array(4 * 2);
    c[1 * 4 + 2] = 0.9;
    expect(confidenceBounds(c, 4, 2, 0.5, 400, 200)).toEqual({ x0: 200, y0: 100, x1: 300, y1: 200 });
  });

  it('is null when the model sees nobody', () => {
    expect(confidenceBounds(new Float32Array(8), 4, 2, 0.5, 400, 200)).toBeNull();
  });
});

describe('nextRiderBox', () => {
  const rider = { x0: 500, y0: 200, x1: 780, y1: 640 };

  it('is null when nothing is seen', () => {
    expect(nextRiderBox([null, null], null, W, H)).toBeNull();
  });

  it('holds everything seen plus the margin, on the grid and inside the frame', () => {
    const box = nextRiderBox([rider, { x0: 450, y0: 100, x1: 600, y1: 300 }], null, W, H)!;
    expect(box.x0).toBeLessThanOrEqual(450 - margin);
    expect(box.y0).toBeLessThanOrEqual(100 - margin);
    expect(box.x1).toBeGreaterThanOrEqual(780 + margin);
    expect(box.y1).toBe(H);
    expect(box.x0 % 16).toBe(0);
  });

  it('keeps the box through small movements', () => {
    const box = nextRiderBox([rider], null, W, H)!;
    const moved = { x0: 504, y0: 204, x1: 776, y1: 636 };
    expect(nextRiderBox([moved], box, W, H)).toBe(box);
  });

  it('grows at once when the rider reaches past it', () => {
    const box = nextRiderBox([rider], null, W, H)!;
    const leaned = { ...rider, x1: rider.x1 + 40 };
    expect(nextRiderBox([leaned], box, W, H)!.x1).toBeGreaterThanOrEqual(leaned.x1 + margin);
  });

  it('shrinks when the box is much too big', () => {
    const big = { x0: 0, y0: 0, x1: 1280, y1: 720 };
    expect(coversFrame(nextRiderBox([rider], big, W, H)!, W, H)).toBe(false);
  });
});

describe('plate crop and exposure ring', () => {
  it('copies the plate inside the box', () => {
    const lab = createLabImage(4 * 3);
    lab.L.forEach((_, i) => (lab.L[i] = i));
    const builder = new BackgroundPlateBuilder(4, 3);
    builder.addFrame(lab);
    const crop = cropPlate(builder.build(), { x0: 1, y0: 1, x1: 3, y1: 3 });
    expect([crop.width, crop.height]).toEqual([2, 2]);
    expect([...crop.L]).toEqual([5, 6, 9, 10]);
  });

  it('follows the background ring even when the rider fills the middle', () => {
    const n = 64 * 64;
    const lab = createLabImage(n);
    lab.L.fill(50);
    const builder = new BackgroundPlateBuilder(64, 64);
    builder.addFrame(lab);
    const plate = builder.build();
    const now = createLabImage(n);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const inside = x >= 8 && x < 56 && y >= 8 && y < 56;
        now.L[y * 64 + x] = inside ? 10 : 55; // rider dark, background 5 brighter
      }
    }
    const roi = { x0: 0, y0: 0, x1: 64, y1: 64 };
    expect(estimateExposureShift(now, plate, roi)).toBeLessThan(0);
    expect(estimateExposureShift(now, plate, roi, 8)).toBeCloseTo(5, 0);
  });
});
