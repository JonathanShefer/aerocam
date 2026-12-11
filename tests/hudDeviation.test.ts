import { describe, expect, it } from 'vitest';
import { deviationLayout, RideAverage, stripFill } from '../src/ui/hudRiding';

const limits = { yellowAbove: 0.04, redAbove: 0.1 };

describe('deviationLayout', () => {
  // Bar spans -4 % … +15 %: 19 points wide.
  it('places the target, the limits and the live value as shares of the bar', () => {
    const l = deviationLayout(0.04, null, limits);
    expect(l.zero).toBeCloseTo(4 / 19, 6);
    expect(l.yellowAt).toBeCloseTo(8 / 19, 6);
    expect(l.redAt).toBeCloseTo(14 / 19, 6);
    expect(l.live).toBeCloseTo(l.yellowAt, 6);
    expect(l.average).toBeNull();
  });

  it('clamps values beyond either end', () => {
    expect(deviationLayout(-0.5, 0.9, limits)).toMatchObject({ live: 0, average: 1 });
  });

  it('has no live marker when nothing is measured', () => {
    expect(deviationLayout(null, 0.02, limits).live).toBeNull();
  });

  it('keeps the bar wide enough when the red limit is close to the yellow one', () => {
    const l = deviationLayout(0, null, { yellowAbove: 0.05, redAbove: 0.05 });
    expect(l.redAt).toBeLessThan(1);
  });
});

describe('RideAverage', () => {
  it('averages measured values and skips gaps', () => {
    const a = new RideAverage();
    expect(a.value).toBeNull();
    [0.02, null, 0.04, Number.NaN, 0.06].forEach((d) => a.add(d));
    expect(a.value).toBeCloseTo(0.04, 9);
    a.reset();
    expect(a.value).toBeNull();
  });
});

describe('stripFill', () => {
  it('fills from the left over the first five minutes, then stays full', () => {
    expect(stripFill(0, 300)).toBe(0);
    expect(stripFill(150, 300)).toBe(0.5);
    expect(stripFill(400, 300)).toBe(1);
    expect(stripFill(5, 0)).toBe(0);
  });
});
