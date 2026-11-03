import { describe, expect, it } from 'vitest';
import { combineScales, depthFactor, referenceSource, toBarPlane, wheelDiameterMm } from '../src/calibration/combine';

describe('combining scale sources', () => {
  it('a clicked base bar gives meters per pixel', () => {
    // 400 mm across 290 px of a 1280-wide frame
    const s = referenceSource({ kind: 'bar', a: { u: 0.4, v: 0.5 }, b: { u: 0.4 + 290 / 1280, v: 0.5 }, lengthM: 0.4 }, 1280, 720, 'bar')!;
    expect(s.lengthPx).toBeCloseTo(290, 6);
    expect(s.metersPerPixel).toBeCloseTo(0.4 / 290, 10);
    expect(referenceSource({ kind: 'gap', a: { u: 0.5, v: 0.5 }, b: { u: 0.501, v: 0.5 }, lengthM: 0.06 }, 1280, 720, 'g')).toBeNull();
  });

  it('weights by ruler length squared, so a long ruler dominates a short one', () => {
    const c = combineScales([
      { id: 'bar', label: 'Base bar', metersPerPixel: 0.0014, lengthPx: 290 },
      { id: 'gap', label: 'Extension gap', metersPerPixel: 0.0015, lengthPx: 43 },
    ])!;
    const wBar = 290 * 290;
    const wGap = 43 * 43;
    expect(c.metersPerPixel).toBeCloseTo((wBar * 0.0014 + wGap * 0.0015) / (wBar + wGap), 12);
    expect(c.metersPerPixel).toBeLessThan(0.001403);
    expect(c.maxDeviation).toBeGreaterThan(0.06);
  });

  it('agrees exactly when every source agrees; nothing to combine is null', () => {
    const c = combineScales([
      { id: 'm', label: 'Marker', metersPerPixel: 0.002, lengthPx: 140 },
      { id: 'w', label: 'Front wheel', metersPerPixel: 0.002, lengthPx: 340 },
    ])!;
    expect(c.metersPerPixel).toBeCloseTo(0.002, 12);
    expect(c.maxDeviation).toBeCloseTo(0, 12);
    expect(combineScales([])).toBeNull();
  });
});

describe('tyre size and depth', () => {
  it('outer wheel diameter from common tyre notations', () => {
    expect(wheelDiameterMm('700x25')).toBe(672);
    expect(wheelDiameterMm('700×28c')).toBe(678);
    expect(wheelDiameterMm('25-622')).toBe(672);
    expect(wheelDiameterMm('650b x 47')).toBe(678);
    expect(wheelDiameterMm('big')).toBeNull();
  });

  it('body behind the bars looks smaller: lengths there scale up', () => {
    expect(depthFactor(200, 35)).toBeCloseTo(1.175, 10);
    expect(depthFactor(null, 35)).toBe(1);
    expect(depthFactor(200, null)).toBe(1);
  });
});

describe('rulers at other depths', () => {
  it('moves a nearer ruler back to the base bar plane: 25 cm ahead at 2 m looks 2/1.75 bigger', () => {
    expect(toBarPlane(0.001, 0.25, 2)).toBeCloseTo((0.001 * 2) / 1.75, 12);
    expect(toBarPlane(0.001, -0.04, 2)).toBeCloseTo((0.001 * 2) / 2.04, 12);
    expect(toBarPlane(0.001, 0, 2)).toBe(0.001);
  });

  it('makes the Felt Shefer tips agree with its base bar', () => {
    // Base bar 44 cm in the bar plane at 1.25 mm/px → 352 px. Tips 9 cm, 25 cm nearer at 2 m:
    // they look 2/1.75 bigger → 9 / 1.25 × 2/1.75 = 82.3 px.
    const barPx = 440 / 1.25;
    const tipsPx = (90 / 1.25) * (2 / 1.75);
    const bar = referenceSource({ kind: 'bar', a: { u: 0.2, v: 0.5 }, b: { u: 0.2 + barPx / 1280, v: 0.5 }, lengthM: 0.44 }, 1280, 720, 'bar')!;
    const naive = referenceSource({ kind: 'gap', a: { u: 0.5, v: 0.4 }, b: { u: 0.5 + tipsPx / 1280, v: 0.4 }, lengthM: 0.09 }, 1280, 720, 'tips')!;
    const tips = referenceSource({ kind: 'gap', a: { u: 0.5, v: 0.4 }, b: { u: 0.5 + tipsPx / 1280, v: 0.4 }, lengthM: 0.09 }, 1280, 720, 'tips', {
      aheadM: 0.25,
      cameraToBarsM: 2,
    })!;
    expect(bar.metersPerPixel).toBeCloseTo(0.00125, 9);
    expect(naive.metersPerPixel / bar.metersPerPixel - 1).toBeCloseTo(-0.125, 6); // 12.5% off without depth
    expect(tips.metersPerPixel).toBeCloseTo(0.00125, 9);
    expect(combineScales([bar, tips])!.maxDeviation).toBeLessThan(1e-9);
  });
});
