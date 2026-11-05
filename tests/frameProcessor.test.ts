import { describe, expect, it } from 'vitest';
import { FrameProcessor, PLATE_FRAMES, WHOLE_FRAME_EVERY, type FrameInput, type PipelineParams } from '../src/vision/frameProcessor';
import type { PixelRect } from '../src/vision/roi';
import { paintRect, solidFrame } from './helpers';

const W = 160;
const H = 90;
const params: PipelineParams = {
  sensitivity: 3.5,
  minColorDistance: 10,
  lightnessWeight: 0.4,
  cleanupRadius: 1,
  maxHoleFraction: 0.002,
  usePersonMask: false,
  personThreshold: 0.5,
  adaptBackground: false,
};
const whole = { x0: 0, y0: 0, x1: W, y1: H };
const frame = (rgba: Uint8ClampedArray, t: number, person: FrameInput['person'] = null, box: PixelRect = whole): FrameInput => ({
  rgba,
  frameWidth: W,
  frameHeight: H,
  box,
  timestampMs: t,
  params,
  roi: null,
  person,
});
const empty = () => solidFrame(W, H, 120, 130, 140);

function withPlate(): { processor: FrameProcessor; t: number } {
  const processor = new FrameProcessor();
  processor.startBackgroundCapture();
  let t = 0;
  for (let i = 0; i < PLATE_FRAMES; i++) processor.process(frame(empty(), (t += 33)));
  return { processor, t };
}

describe('FrameProcessor', () => {
  it('reports capture before the first frame and asks for an empty scene', () => {
    const processor = new FrameProcessor();
    expect(processor.status().background.status).toBe('none');
    processor.startBackgroundCapture();
    expect(processor.status().background).toEqual({ status: 'capturing', captured: 0, total: PLATE_FRAMES });
    expect(processor.status().sceneMustBeEmpty).toBe(true);
  });

  it('has a plate after PLATE_FRAMES frames', () => {
    const { processor } = withPlate();
    expect(processor.status().background).toEqual({ status: 'ready', frameCount: PLATE_FRAMES });
  });

  it('measures a rider of known area once the empty scene was checked', () => {
    const { processor, t } = withPlate();
    let now = t;
    for (let i = 0; i < 40 && processor.status().sceneMustBeEmpty; i++) processor.process(frame(empty(), (now += 33)));
    expect(processor.status().sceneMustBeEmpty).toBe(false);
    const rider = empty();
    paintRect(rider, W, 50, 20, 110, 80, 20, 20, 30); // 60 × 60
    expect(processor.process(frame(rider, now + 33)).silhouettePx).toBe(3600);
  });

  it('ignores an AI mask while the scene has to stay empty', () => {
    const processor = new FrameProcessor();
    processor.startBackgroundCapture();
    const out = processor.process(frame(empty(), 33, { confidence: new Float32Array(4).fill(1), width: 2, height: 2 }));
    expect(out.personMask).toBeNull();
    expect(out.silhouettePx).toBe(0);
  });

  it("keeps using the AI's last answer on frames it skipped", () => {
    const { processor, t } = withPlate();
    let now = t;
    for (let i = 0; i < 40 && processor.status().sceneMustBeEmpty; i++) processor.process(frame(empty(), (now += 33)));
    const person = { confidence: new Float32Array(4).fill(1), width: 2, height: 2 };
    expect(processor.process(frame(empty(), (now += 33), person)).personMask).not.toBeNull();
    expect(processor.process(frame(empty(), (now += 33), 'previous')).personMask).not.toBeNull();
    expect(processor.process(frame(empty(), (now += 33), null)).personMask).toBeNull();
    expect(processor.process(frame(empty(), (now += 33), 'previous')).personMask).toBeNull();
  });

  it('drops the plate when the frame size changes', () => {
    const { processor } = withPlate();
    const small = { x0: 0, y0: 0, x1: 80, y1: 45 };
    processor.process({ ...frame(solidFrame(80, 45, 120, 130, 140), 2000), frameWidth: 80, frameHeight: 45, box: small });
    expect(processor.status().background.status).toBe('none');
  });

  describe('rider box', () => {
    const riderFrame = () => {
      const rider = empty();
      paintRect(rider, W, 60, 30, 80, 60, 20, 20, 30); // 20 × 30
      return rider;
    };
    const crop = (rgba: Uint8ClampedArray, box: PixelRect) => {
      const w = box.x1 - box.x0;
      const out = new Uint8ClampedArray(w * (box.y1 - box.y0) * 4);
      for (let y = box.y0; y < box.y1; y++) out.set(rgba.subarray((y * W + box.x0) * 4, (y * W + box.x1) * 4), (y - box.y0) * w * 4);
      return out;
    };
    function ready() {
      const { processor, t } = withPlate();
      let now = t;
      for (let i = 0; i < 40 && processor.status().sceneMustBeEmpty; i++) processor.process(frame(empty(), (now += 33)));
      processor.process(frame(riderFrame(), (now += 33)));
      return { processor, now };
    }

    it('asks for the whole frame until the plate is ready, then for the box around the rider', () => {
      expect(new FrameProcessor().status().box).toBeNull();
      const box = ready().processor.status().box;
      expect(box).not.toBeNull();
      expect(box!.x0).toBeLessThanOrEqual(60);
      expect(box!.x1).toBeGreaterThanOrEqual(80);
      expect((box!.x1 - box!.x0) * (box!.y1 - box!.y0)).toBeLessThan(W * H);
    });

    it('measures the same area from the box as from the whole frame', () => {
      const { processor, now } = ready();
      const box = processor.status().box!;
      const out = processor.process(frame(crop(riderFrame(), box), now + 33, null, box));
      expect(out.silhouettePx).toBe(600);
      expect(out.silhouetteMask.length).toBe(W * H);
      expect(out.silhouetteMask[45 * W + 70]).toBe(1);
      expect(out.silhouetteMask[45 * W + 40]).toBe(0);
    });

    it('goes back to the whole frame when the rider is gone', () => {
      const { processor, now } = ready();
      const box = processor.status().box!;
      processor.process(frame(crop(empty(), box), now + 33, null, box));
      expect(processor.status().box).toBeNull();
    });

    it('checks the whole frame every WHOLE_FRAME_EVERY frames', () => {
      const { processor, now } = ready();
      let t = now;
      let frames = 0;
      for (; frames < WHOLE_FRAME_EVERY + 1 && processor.status().box; frames++) {
        const box = processor.status().box!;
        processor.process(frame(crop(riderFrame(), box), (t += 33), null, box));
      }
      expect(frames).toBe(WHOLE_FRAME_EVERY);
    });

    it('does not build the plate from a stale box', () => {
      const { processor, now } = ready();
      const box = processor.status().box!;
      processor.startBackgroundCapture();
      processor.process(frame(crop(empty(), box), now + 33, null, box));
      expect(processor.status().background).toEqual({ status: 'capturing', captured: 0, total: PLATE_FRAMES });
    });
  });
});
