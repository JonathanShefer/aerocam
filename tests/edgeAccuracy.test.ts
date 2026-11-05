import { describe, expect, it } from 'vitest';
import { FrameProcessor, PLATE_FRAMES, type PersonConfidence, type PipelineParams } from '../src/vision/frameProcessor';
import type { Mask } from '../src/vision/maskOps';
import { dilate } from '../src/vision/morphology';

// How close the silhouette's edge lands to a rider of known shape, measured at camera resolution.
// The limits are the best values so far: a change may beat them, never lose to them.
const CAM_W = 1280;
const CAM_H = 720;
const AI_W = 256;
const AI_H = 144;

const params: PipelineParams = {
  sensitivity: 3.5,
  minColorDistance: 10,
  lightnessWeight: 0.4,
  cleanupRadius: 2,
  maxHoleFraction: 0.002,
  usePersonMask: true,
  personThreshold: 0.5,
  adaptBackground: false,
};

/** A head-on rider with curved edges: helmet, shoulders, arms, wheel. */
function riderAt(x: number, y: number): boolean {
  const ellipse = (cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  return (
    ellipse(640, 170, 62, 74) ||
    ellipse(640, 340, 170, 120) ||
    ellipse(470, 400, 42, 110) ||
    ellipse(810, 400, 42, 110) ||
    ellipse(640, 560, 30, 150)
  );
}

function truthMask(): Mask {
  const m = new Uint8Array(CAM_W * CAM_H);
  for (let y = 0; y < CAM_H; y++) for (let x = 0; x < CAM_W; x++) m[y * CAM_W + x] = riderAt(x + 0.5, y + 0.5) ? 1 : 0;
  return m;
}

/** Small repeatable noise, like a webcam's. */
function noise(amplitude = 6): () => number {
  let s = 12345;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32 - 0.5) * amplitude;
  };
}

/** How much of each camera pixel is rider: a real lens never gives a hard edge (3 × 3 blur). */
function softEdges(truth: Mask): Float32Array {
  const out = new Float32Array(CAM_W * CAM_H);
  for (let y = 1; y < CAM_H - 1; y++) {
    for (let x = 1; x < CAM_W - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += truth[(y + dy) * CAM_W + x + dx] ?? 0;
      out[y * CAM_W + x] = sum / 9;
    }
  }
  return out;
}

/** The frame as the processor gets it, `step` = 1 at camera size, 2 for a half-size frame (pixels averaged). */
function frameRgba(share: Float32Array | null, step: number, next: () => number, kit: Kit = () => [35, 45, 70]): Uint8ClampedArray {
  const w = CAM_W / step;
  const h = CAM_H / step;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const channels = [0, 0, 0];
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const cx = x * step + dx;
          const s = share ? (share[(y * step + dy) * CAM_W + cx] ?? 0) : 0;
          const bg = 150 + (40 * cx) / CAM_W;
          const [r, g, b] = kit(cx, y * step + dy, bg);
          channels[0]! += bg * (1 - s) + r * s + next();
          channels[1]! += bg * (1 - s) + g * s + next();
          channels[2]! += (bg + 10) * (1 - s) + b * s + next();
        }
      }
      const o = (y * w + x) * 4;
      out[o] = channels[0]! / (step * step);
      out[o + 1] = channels[1]! / (step * step);
      out[o + 2] = channels[2]! / (step * step);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** What the AI model gives: the shape at its own low resolution. */
function aiConfidence(truth: Mask): PersonConfidence {
  const confidence = new Float32Array(AI_W * AI_H);
  for (let y = 0; y < AI_H; y++) {
    for (let x = 0; x < AI_W; x++) {
      const cx = Math.floor(((x + 0.5) * CAM_W) / AI_W);
      const cy = Math.floor(((y + 0.5) * CAM_H) / AI_H);
      confidence[y * AI_W + x] = truth[cy * CAM_W + cx] ?? 0;
    }
  }
  return { confidence, width: AI_W, height: AI_H };
}

/** An AI mask that spills past the rider, as a real model does around the head and shoulders. */
function grown(truth: Mask, px: number): Mask {
  if (px === 0) return truth;
  const out = new Uint8Array(truth.length);
  dilate(truth, out, CAM_W, CAM_H, px, new Uint8Array(truth.length));
  return out;
}

function edgeError(mask: Mask, step: number, truth: Mask): { iou: number; edgePx: number } {
  const w = CAM_W / step;
  let both = 0;
  let either = 0;
  let edge = 0;
  for (let y = 0; y < CAM_H; y++) {
    for (let x = 0; x < CAM_W; x++) {
      const t = truth[y * CAM_W + x] ?? 0;
      const m = mask[Math.floor(y / step) * w + Math.floor(x / step)] ?? 0;
      if (t && m) both++;
      if (t || m) either++;
      if (t && (!truth[y * CAM_W + x - 1] || !truth[y * CAM_W + x + 1] || !truth[(y - 1) * CAM_W + x] || !truth[(y + 1) * CAM_W + x])) edge++;
    }
  }
  return { iou: both / either, edgePx: (either - both) / edge };
}

type Kit = (x: number, y: number, background: number) => [number, number, number];
type Scene = { aiGrowPx?: number; camouflage?: boolean; kit?: Kit; noise?: number };

/** Kit matching the background on the left shoulder: colour sees nothing there, only the AI does. */
function hideShoulder(share: Float32Array): void {
  for (let y = 300; y < 380; y++) for (let x = 460; x < 520; x++) share[y * CAM_W + x] = 0;
}

function measure(step: number, withAi: boolean, scene: Scene = {}): { iou: number; edgePx: number; boxShare: number; recall: number } {
  const truth = truthMask();
  const share = softEdges(truth);
  if (scene.camouflage) hideShoulder(share);
  const next = noise(scene.noise);
  const w = CAM_W / step;
  const h = CAM_H / step;
  const whole = { x0: 0, y0: 0, x1: w, y1: h };
  const processor = new FrameProcessor();
  processor.startBackgroundCapture();
  const send = (rgba: Uint8ClampedArray, t: number, person: PersonConfidence | null, box = whole) =>
    processor.process({ rgba, frameWidth: w, frameHeight: h, box, timestampMs: t, params, roi: null, person });
  let t = 0;
  for (let i = 0; i < PLATE_FRAMES; i++) send(frameRgba(null, step, next), (t += 33), null);
  for (let i = 0; i < 40 && processor.status().sceneMustBeEmpty; i++) send(frameRgba(null, step, next), (t += 33), null);
  const person = withAi ? aiConfidence(grown(truth, scene.aiGrowPx ?? 0)) : null;
  const rgba = frameRgba(share, step, next, scene.kit);
  send(rgba.slice(), (t += 33), person);
  const box = processor.status().box ?? whole;
  const bw = box.x1 - box.x0;
  const crop = new Uint8ClampedArray(bw * (box.y1 - box.y0) * 4);
  for (let y = box.y0; y < box.y1; y++) crop.set(rgba.subarray((y * w + box.x0) * 4, (y * w + box.x1) * 4), (y - box.y0) * bw * 4);
  const out = send(crop, t + 33, person, box);
  let hit = 0;
  let total = 0;
  for (let y = 0; y < CAM_H; y++) {
    for (let x = 0; x < CAM_W; x++) {
      if (!truth[y * CAM_W + x]) continue;
      total++;
      hit += out.silhouetteMask[Math.floor(y / step) * w + Math.floor(x / step)] ?? 0;
    }
  }
  return { ...edgeError(out.silhouetteMask, step, truth), boxShare: (bw * (box.y1 - box.y0)) / (w * h), recall: hit / total };
}

describe('silhouette edge against a rider of known shape', { timeout: 30_000 }, () => {
  it('full resolution in the box is sharper than a half-size frame', () => {
    const half = measure(2, false);
    const full = measure(1, false);
    expect(full.boxShare).toBeLessThan(0.5);
    expect(half.edgePx).toBeLessThanOrEqual(0.57);
    expect(full.edgePx).toBeLessThanOrEqual(0.19);
    expect(full.iou).toBeGreaterThanOrEqual(0.996);
  });

  it('the AI outline stays whole, with a clean edge', () => {
    const { iou, recall, edgePx } = measure(1, true);
    expect(recall).toBeGreaterThanOrEqual(0.995);
    expect(iou).toBeGreaterThanOrEqual(0.985);
    expect(edgePx).toBeLessThanOrEqual(0.9);
  });

  it('kit matching the background is held by the AI, to the edge', () => {
    expect(measure(1, true, { camouflage: true }).recall).toBeGreaterThanOrEqual(0.995);
  });

  const closeKit: Kit = (_x, _y, bg) => [bg - 14, bg - 14, bg - 6];
  const halfCloseKit: Kit = (x, y, bg) => (x < 640 ? closeKit(x, y, bg) : [35, 45, 70]);

  it('the whole rider comes first: kit close to the background keeps the AI outline', () => {
    expect(measure(1, true, { kit: closeKit }).recall).toBeGreaterThanOrEqual(0.99);
    expect(measure(1, true, { kit: halfCloseKit }).recall).toBeGreaterThanOrEqual(0.975);
  });

  it('a noisy camera keeps the whole rider too', () => {
    expect(measure(1, true, { noise: 24 }).recall).toBeGreaterThanOrEqual(0.99);
    expect(measure(1, true, { noise: 24, kit: closeKit }).recall).toBeGreaterThanOrEqual(0.99);
  });
});
