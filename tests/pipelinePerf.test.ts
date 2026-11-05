import { describe, expect, it } from 'vitest';
import { adaptPlate, BackgroundPlateBuilder } from '../src/vision/backgroundModel';
import { dilate } from '../src/vision/morphology';
import { rgbaToLab } from '../src/vision/colorSpace';
import { SegmentationBuffers, segmentFrame } from '../src/vision/segmentFrame';
import { fullFrame } from '../src/vision/roi';
import { FrameProcessor, PLATE_FRAMES, type FrameInput } from '../src/vision/frameProcessor';
import { bestTimeMs, machineBusy, paintRect, solidFrame } from './helpers';

// Budget check for the per-frame work at processing resolution (camera frames arrive every 33 ms).
describe.skipIf(machineBusy)('segmentation speed at 640×360', () => {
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

    const best = bestTimeMs(() => {
      rgbaToLab(frame, buf.lab);
      segmentFrame(buf.lab, plate, null, params, fullFrame(W, H), buf);
    });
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
    const best = bestTimeMs(() => {
      dilate(out.silhouetteMask, buf.guard, W, H, 8, buf.tmpA);
      adaptPlate(plate, buf.lab, params, 0, buf.guard, fullFrame(W, H), 0.001);
    });
    // Runs every 4th frame, so the per-frame share is a quarter of this.
    console.log(`adapt 640×360: best ${best.toFixed(1)} ms`);
    expect(best).toBeLessThan(15);
  });
});

describe.skipIf(machineBusy)('frame processor at 1280×720', () => {
  it('a rider box (about 40 % of the frame) at full resolution stays under a camera frame', () => {
    const W = 1280;
    const H = 720;
    const box = { x0: 336, y0: 48, x1: 944, y1: 720 };
    const bw = box.x1 - box.x0;
    const bh = box.y1 - box.y0;
    const params = { sensitivity: 3.5, minColorDistance: 10, lightnessWeight: 0.4, cleanupRadius: 2, maxHoleFraction: 0.002, usePersonMask: false, personThreshold: 0.5, adaptBackground: false };
    const base = { frameWidth: W, frameHeight: H, timestampMs: 0, params, roi: null, person: null };
    const whole: FrameInput = { ...base, rgba: solidFrame(W, H, 120, 130, 140), box: fullFrame(W, H) };
    const processor = new FrameProcessor();
    processor.startBackgroundCapture();
    for (let i = 0; i < PLATE_FRAMES + 20; i++) processor.process(whole);
    const crop = solidFrame(bw, bh, 120, 130, 140);
    paintRect(crop, bw, 150, 40, 450, bh, 20, 20, 30);
    const input: FrameInput = { ...base, rgba: crop, box };
    const best = bestTimeMs(() => processor.process(input));
    const wholeMs = bestTimeMs(() => processor.process(whole), 5, 10, 800);
    console.log(`box ${best.toFixed(1)} ms, whole frame ${wholeMs.toFixed(1)} ms`);
    expect(best).toBeLessThan(33);
  });
});
