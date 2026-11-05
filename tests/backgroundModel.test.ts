import { describe, expect, it } from 'vitest';
import { adaptPlate, BackgroundPlateBuilder, backgroundDifferenceMask, estimateExposureShift } from '../src/vision/backgroundModel';
import { createLabImage, type LabImage } from '../src/vision/colorSpace';
import { countForeground } from '../src/vision/maskOps';
import { fullFrame } from '../src/vision/roi';
import { emptyMask, fillRect } from './helpers';

const W = 40;
const H = 30;
const N = W * H;

function uniformLab(L: number, a = 0, b = 0): LabImage {
  const lab = createLabImage(N);
  lab.L.fill(L);
  lab.a.fill(a);
  lab.b.fill(b);
  return lab;
}

const params = { sensitivity: 3, minColorDistance: 10, lightnessWeight: 1 };

describe('BackgroundPlateBuilder', () => {
  it('averages frames and measures per-pixel variance', () => {
    const builder = new BackgroundPlateBuilder(W, H);
    builder.addFrame(uniformLab(40));
    builder.addFrame(uniformLab(60));
    const plate = builder.build();
    expect(plate.frameCount).toBe(2);
    expect(plate.L[0]).toBeCloseTo(50, 5);
    expect(plate.varL[0]).toBeCloseTo(100, 3); // values ±10 around 50
    expect(plate.varAB[0]).toBeCloseTo(0, 6);
  });

  it('refuses to build with no frames', () => {
    expect(() => new BackgroundPlateBuilder(W, H).build()).toThrow();
  });
});

describe('backgroundDifferenceMask', () => {
  const builder = new BackgroundPlateBuilder(W, H);
  builder.addFrame(uniformLab(50));
  const plate = builder.build();

  it('flags exactly the changed 10×10 region', () => {
    const frame = uniformLab(50);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) frame.a[y * W + x] = 30;
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, plate, params, fullFrame(W, H), out);
    expect(countForeground(out)).toBe(100);
  });

  it('ignores changes below the minimum color distance', () => {
    const frame = uniformLab(50, 5, 5); // distance ≈ 7.07 < 10
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, plate, params, fullFrame(W, H), out);
    expect(countForeground(out)).toBe(0);
  });

  it('compensates a global exposure change', () => {
    const frame = uniformLab(65); // whole scene 15 L brighter
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) frame.L[y * W + x] = 95; // object
    expect(estimateExposureShift(frame, plate, fullFrame(W, H))).toBeCloseTo(15, 0);
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, plate, params, fullFrame(W, H), out);
    expect(countForeground(out)).toBe(100);
  });

  it('down-weights lightness so a shadow is ignored', () => {
    const frame = uniformLab(50);
    for (let i = 0; i < 100; i++) frame.L[i] = 30; // shadow: darker, same color
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, plate, { ...params, lightnessWeight: 0.4 }, fullFrame(W, H), out);
    expect(countForeground(out)).toBe(0);
  });

  it('raises the threshold for noisy pixels', () => {
    const noisy = new BackgroundPlateBuilder(W, H);
    noisy.addFrame(uniformLab(50, -10));
    noisy.addFrame(uniformLab(50, 10)); // σ_a = 10 → threshold 30
    const frame = uniformLab(50, 20); // 20 away from mean 0
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, noisy.build(), params, fullFrame(W, H), out);
    expect(countForeground(out)).toBe(0);
  });

  it('never marks pixels outside the region of interest', () => {
    const frame = uniformLab(50);
    for (let y = 0; y < 5; y++) frame.a.fill(40, y * W, (y + 1) * W); // a band, not the whole scene
    const out = new Uint8Array(N);
    backgroundDifferenceMask(frame, plate, params, { x0: 0, y0: 0, x1: 10, y1: 5 }, out);
    expect(countForeground(out)).toBe(50);
  });
});

describe('adaptPlate (slow light changes)', () => {
  const plateAt = (L: number) => {
    const b = new BackgroundPlateBuilder(W, H);
    b.addFrame(uniformLab(L));
    return b.build();
  };

  it('follows a slow local light change on background pixels only', () => {
    const plate = plateAt(50);
    // A light patch in the top-left quarter (+4 L: under the 10-unit floor × 0.6), a guarded rider area elsewhere.
    const frame = uniformLab(50);
    for (let y = 0; y < 15; y++) for (let x = 0; x < 20; x++) frame.L[y * W + x] = 54;
    const guard = fillRect(emptyMask(W, H), W, 0, 0, 5, 5); // rider overlaps the patch corner
    for (let i = 0; i < 200; i++) adaptPlate(plate, frame, params, 0, guard, fullFrame(W, H), 0.05);
    expect(plate.L[10 * W + 10]).toBeCloseTo(54, 2); // background followed the light
    expect(plate.L[2 * W + 2]).toBe(50); // guarded: untouched
    expect(plate.L[20 * W + 30]).toBe(50); // unchanged area stays
  });

  it('never absorbs a real object (clearly above the threshold)', () => {
    const plate = plateAt(50);
    const frame = uniformLab(50);
    for (let i = 0; i < 20 * 20; i++) frame.L[i] = 80; // a new object, not guarded
    for (let i = 0; i < 200; i++) adaptPlate(plate, frame, params, 0, emptyMask(W, H), fullFrame(W, H), 0.05);
    expect(plate.L[0]).toBe(50);
  });

  it('keeps the global exposure shift out of the plate', () => {
    const plate = plateAt(50);
    const frame = uniformLab(57);
    for (let i = 0; i < 50; i++) adaptPlate(plate, frame, params, 7, emptyMask(W, H), fullFrame(W, H), 0.2);
    expect(plate.L[0]).toBeCloseTo(50, 6);
  });
});
