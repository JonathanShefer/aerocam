import { describe, expect, it } from 'vitest';
import { adaptPlate, BackgroundPlateBuilder } from '../src/vision/backgroundModel';
import { dilate } from '../src/vision/morphology';
import { rgbaToLab } from '../src/vision/colorSpace';
import { SegmentationBuffers, segmentFrame } from '../src/vision/segmentFrame';
import { fullFrame } from '../src/vision/roi';
import { paintRect, solidFrame } from './helpers';

// Budget check for the per-frame work at processing resolution (camera frames arrive every 33 ms).
describe('segmentation speed at 640×360', () => {
  it('Lab conversion + background mask + cleanup stays well under 33 ms', () => {
    const W = 640;
    const H = 360;
    const buf = new SegmentationBuffers(W, H);
    const builder = new BackgroundPlateBuilder(W, H);
    rgbaToLab(solidFrame(W, H, 120, 130, 140), buf.lab);
    builder.addFrame(buf.lab);
    const plate = builder.build();
    const frame = solidFrame(W, H, 120, 130, 140);
    paintRect(frame, W, 200, 40, 440, 360, 20, 20, 30);
    const params = { sensitivity: 3.5, minColorDistance: 10, lightnessWeight: 0.4, cleanupRadius: 2, maxHoleFraction: 0.002 };

    const runs = 20;
    let best = Infinity;
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      rgbaToLab(frame, buf.lab);
      segmentFrame(buf.lab, plate, null, params, fullFrame(W, H), buf);
      best = Math.min(best, performance.now() - t0);
    }
    console.log(`segmentFrame 640×360: best ${best.toFixed(1)} ms`);
    expect(best).toBeLessThan(25);
  });

  it('the slow background update (dilate + adapt) costs little per frame', () => {
    const W = 640;
    const H = 360;
    const buf = new SegmentationBuffers(W, H);
    const builder = new BackgroundPlateBuilder(W, H);
    rgbaToLab(solidFrame(W, H, 120, 130, 140), buf.lab);
    builder.addFrame(buf.lab);
    const plate = builder.build();
    const frame = solidFrame(W, H, 120, 130, 140);
    paintRect(frame, W, 200, 40, 440, 360, 20, 20, 30);
    rgbaToLab(frame, buf.lab);
    const params = { sensitivity: 3.5, minColorDistance: 10, lightnessWeight: 0.4, cleanupRadius: 2, maxHoleFraction: 0.002 };
    const out = segmentFrame(buf.lab, plate, null, params, fullFrame(W, H), buf);
    let best = Infinity;
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      dilate(out.silhouetteMask, buf.guard, W, H, 8, buf.tmpA);
      adaptPlate(plate, buf.lab, params, 0, buf.guard, fullFrame(W, H), 0.001);
      best = Math.min(best, performance.now() - t0);
    }
    // Runs every 4th frame, so the per-frame share is a quarter of this.
    console.log(`adapt 640×360: best ${best.toFixed(1)} ms`);
    expect(best).toBeLessThan(15);
  });
});
