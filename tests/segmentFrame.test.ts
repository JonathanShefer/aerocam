import { describe, expect, it } from 'vitest';
import { BackgroundPlateBuilder } from '../src/vision/backgroundModel';
import { rgbaToLab } from '../src/vision/colorSpace';
import { SegmentationBuffers, segmentFrame } from '../src/vision/segmentFrame';
import { fullFrame } from '../src/vision/roi';
import { fillRect, paintRect, solidFrame } from './helpers';

const W = 320;
const H = 180;
const params = { sensitivity: 3, minColorDistance: 10, lightnessWeight: 0.5, cleanupRadius: 2, maxHoleFraction: 0.002 };

function grayPlate(buf: SegmentationBuffers) {
  const builder = new BackgroundPlateBuilder(W, H);
  rgbaToLab(solidFrame(W, H, 128, 128, 128), buf.lab);
  for (let i = 0; i < 3; i++) builder.addFrame(buf.lab);
  return builder.build();
}

describe('segmentFrame', () => {
  it('measures a 100×100 object on a plain background as exactly 10,000 px', () => {
    const buf = new SegmentationBuffers(W, H);
    const plate = grayPlate(buf);
    const frame = solidFrame(W, H, 128, 128, 128);
    paintRect(frame, W, 50, 40, 150, 140, 200, 30, 30);
    rgbaToLab(frame, buf.lab);
    const out = segmentFrame(buf.lab, plate, null, params, fullFrame(W, H), buf);
    expect(out.silhouettePx).toBe(10_000);
  });

  it('removes noise specks, fills a small hole and drops a smaller second blob', () => {
    const buf = new SegmentationBuffers(W, H);
    const plate = grayPlate(buf);
    const frame = solidFrame(W, H, 128, 128, 128);
    paintRect(frame, W, 50, 40, 150, 140, 30, 30, 200); // main 100×100
    paintRect(frame, W, 95, 85, 98, 88, 128, 128, 128); // 3×3 hole
    paintRect(frame, W, 250, 20, 270, 40, 30, 200, 30); // 20×20 second blob
    paintRect(frame, W, 10, 170, 11, 171, 255, 255, 0); // 1-px speck
    rgbaToLab(frame, buf.lab);
    const out = segmentFrame(buf.lab, plate, null, params, fullFrame(W, H), buf);
    expect(out.silhouettePx).toBe(10_000);
  });

  it('unions the person mask with the background mask', () => {
    const buf = new SegmentationBuffers(W, H);
    const plate = grayPlate(buf);
    const frame = solidFrame(W, H, 128, 128, 128);
    paintRect(frame, W, 0, 100, 100, 150, 30, 30, 200); // "bike": 100×50 = 5000
    rgbaToLab(frame, buf.lab);
    const person = fillRect(new Uint8Array(W * H), W, 50, 20, 100, 120); // 50×100, overlaps 20 rows
    const out = segmentFrame(buf.lab, plate, person, params, fullFrame(W, H), buf);
    // 5000 + 5000 − overlap (50 × 20 = 1000)
    expect(out.silhouettePx).toBe(9_000);
  });

  it('works with the person mask only (no background captured)', () => {
    const buf = new SegmentationBuffers(W, H);
    const person = fillRect(new Uint8Array(W * H), W, 10, 10, 110, 110);
    const out = segmentFrame(null, null, person, params, fullFrame(W, H), buf);
    expect(out.backgroundMask).toBeNull();
    expect(out.silhouettePx).toBe(10_000);
  });

  it('clips everything to the region of interest', () => {
    const buf = new SegmentationBuffers(W, H);
    const person = fillRect(new Uint8Array(W * H), W, 0, 0, 100, 100);
    const out = segmentFrame(null, null, person, params, { x0: 0, y0: 0, x1: 100, y1: 40 }, buf);
    expect(out.silhouettePx).toBe(4_000);
  });

  it('is empty with neither mask', () => {
    const buf = new SegmentationBuffers(W, H);
    expect(segmentFrame(null, null, null, params, fullFrame(W, H), buf).silhouettePx).toBe(0);
  });
});
