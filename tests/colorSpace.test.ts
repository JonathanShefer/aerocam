import { describe, expect, it } from 'vitest';
import { createLabImage, rgbaToLab, srgbToLab } from '../src/vision/colorSpace';

describe('srgbToLab', () => {
  it('white is L=100, a=b=0', () => {
    const [L, a, b] = srgbToLab(255, 255, 255);
    expect(L).toBeCloseTo(100, 2);
    expect(a).toBeCloseTo(0, 2);
    expect(b).toBeCloseTo(0, 2);
  });
  it('black is L=0', () => {
    expect(srgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 6);
  });
  it('pure red matches the reference Lab value (53.24, 80.09, 67.20)', () => {
    const [L, a, b] = srgbToLab(255, 0, 0);
    expect(L).toBeCloseTo(53.24, 1);
    expect(a).toBeCloseTo(80.09, 1);
    expect(b).toBeCloseTo(67.2, 1);
  });
  it('grays have no color', () => {
    const [, a, b] = srgbToLab(128, 128, 128);
    expect(Math.abs(a)).toBeLessThan(0.01);
    expect(Math.abs(b)).toBeLessThan(0.01);
  });
});

describe('rgbaToLab', () => {
  it('converts every pixel of a buffer', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 255, 255, 255, 255]);
    const lab = createLabImage(2);
    rgbaToLab(rgba, lab);
    expect(lab.L[0]).toBeCloseTo(53.24, 1);
    expect(lab.L[1]).toBeCloseTo(100, 2);
  });
});
