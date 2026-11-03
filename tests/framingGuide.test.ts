import { describe, expect, it } from 'vitest';
import { computeFramingGuide } from '../src/ui/guides/framingGuide';

describe('computeFramingGuide', () => {
  const g = computeFramingGuide(1280, 720);

  it('puts the centerline in the middle of the frame', () => {
    expect(g.centerlineX).toBe(640);
  });

  it('insets the safe frame 5% on every side', () => {
    expect(g.safeFrame).toEqual({ x: 64, y: 36, width: 1152, height: 648 });
  });

  it('places the shoulder band between 30% and 44% of height', () => {
    expect(g.shoulderBand.top).toBeCloseTo(216, 6);
    expect(g.shoulderBand.bottom).toBeCloseTo(316.8, 6);
  });

  it('scales with resolution', () => {
    const small = computeFramingGuide(640, 360);
    expect(small.lineWidth).toBe(1);
    expect(g.lineWidth).toBe(2);
    expect(g.cornerArm).toBeCloseTo(small.cornerArm * 2, 6);
  });
});
