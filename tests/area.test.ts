import { describe, expect, it } from 'vitest';
import { frameCoverage, toCameraPixels } from '../src/metrics/area';

describe('area', () => {
  it('scales processing pixels to camera pixels (640×360 → 1280×720 is ×4)', () => {
    expect(toCameraPixels(10_000, 640, 360, 1280, 720)).toBe(40_000);
  });
  it('is identity at the same size', () => {
    expect(toCameraPixels(123, 640, 360, 640, 360)).toBe(123);
  });
  it('guards against zero size', () => {
    expect(toCameraPixels(10, 0, 0, 1280, 720)).toBe(0);
  });
  it('coverage of 10,000 px in 200×100 is 50%', () => {
    expect(frameCoverage(10_000, 200, 100)).toBe(0.5);
  });
});
