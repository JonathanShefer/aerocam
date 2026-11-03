import { describe, expect, it } from 'vitest';
import {
  cameraDistance,
  DEFAULT_FOCAL_PER_WIDTH,
  distanceFromFocal,
  distanceFromTwoPlanes,
  focalFromDistance,
} from '../src/calibration/distance';

// A pinhole camera with f = 1000 px: m/px at distance D is D / 1000.
const F = 1000;
const mppAt = (d: number) => d / F;

describe('camera distance', () => {
  it('finds the distance from two planes 25 cm apart', () => {
    for (const d of [1.5, 2, 2.5]) {
      expect(distanceFromTwoPlanes(mppAt(d), mppAt(d - 0.25), 0.25)).toBeCloseTo(d, 9);
    }
  });

  it('refuses planes that barely differ or land outside the room', () => {
    expect(distanceFromTwoPlanes(0.002, 0.002, 0.25)).toBeNull();
    expect(distanceFromTwoPlanes(0.002, 0.0019999, 0.25)).toBeNull();
    expect(distanceFromTwoPlanes(0.002, 0.001, 0.25)).toBeNull(); // would be 0.5 m
  });

  it('learns the lens once, then the marker alone gives the distance', () => {
    // 14 cm marker at 2.1 m spans 0.14 · 1000 / 2.1 = 66.7 px.
    const side = (0.14 * F) / 2.1;
    expect(focalFromDistance(side, 0.14, 2.1)).toBeCloseTo(F, 9);
    expect(distanceFromFocal(F, 0.14, side)).toBeCloseTo(2.1, 9);
  });

  it('prefers both planes, then the marker with the learned lens, then a typical lens, then 2 m', () => {
    const base = { barMpp: mppAt(2.2), tipsMpp: mppAt(1.95), tipsAheadM: 0.25, markerSidePx: (0.14 * F) / 2.2, markerSizeM: 0.14, focalPerWidth: F / 1280, cameraWidth: 1280 };
    const both = cameraDistance(base);
    expect(both.source).toBe('tips+bar');
    expect(both.meters).toBeCloseTo(2.2, 9);
    const marker = cameraDistance({ ...base, tipsMpp: null });
    expect(marker.source).toBe('marker');
    expect(marker.meters).toBeCloseTo(2.2, 9);
    const guess = cameraDistance({ ...base, tipsMpp: null, focalPerWidth: null });
    expect(guess.source).toBe('marker (lens estimate)');
    expect(guess.meters).toBeCloseTo((DEFAULT_FOCAL_PER_WIDTH * 1280 * 0.14) / base.markerSidePx, 9);
    expect(cameraDistance({ ...base, tipsMpp: null, markerSidePx: null })).toEqual({ meters: 2, source: 'default' });
  });
});
