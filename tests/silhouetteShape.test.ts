import { describe, expect, it } from 'vitest';
import { measureShape, middleRow } from '../src/vision/silhouetteShape';
import { emptyMask, fillRect } from './helpers';

describe('silhouette shape', () => {
  const w = 100;
  const h = 100;
  // Head 10×10 at rows 10–19, torso 40 wide at rows 20–49, legs 20 wide at rows 50–89.
  const rider = () => {
    const m = emptyMask(w, h);
    fillRect(m, w, 45, 10, 55, 20);
    fillRect(m, w, 30, 20, 70, 50);
    fillRect(m, w, 40, 50, 60, 90);
    return m;
  };

  it('counts only above the split, finds the head top and the widest row', () => {
    const s = measureShape(rider(), w, h, 50);
    expect(s.upperPx).toBe(100 + 1200);
    expect(s.headTopRow).toBe(10);
    expect(s.upperWidthPx).toBe(40);
    expect(s.centerX).toBeCloseTo(49.5, 10); // symmetric about x = 49.5
    // head rows 10–19 (100 px, mean 14.5) + torso rows 20–49 (1,200 px, mean 34.5)
    expect(s.centerY).toBeCloseTo((100 * 14.5 + 1200 * 34.5) / 1300, 10);
  });

  it('a sideways shift moves the centre', () => {
    const m = emptyMask(w, h);
    fillRect(m, w, 40, 20, 60, 50);
    const shifted = emptyMask(w, h);
    fillRect(shifted, w, 45, 20, 65, 50);
    expect(measureShape(shifted, w, h, 50).centerX! - measureShape(m, w, h, 50).centerX!).toBeCloseTo(5, 10);
  });

  it('a raised head moves the head top and adds upper area; legs do not count', () => {
    const m = rider();
    fillRect(m, w, 45, 5, 55, 10); // head 5 rows higher
    fillRect(m, w, 35, 90, 65, 95); // legs move: below the split
    const s = measureShape(m, w, h, 50);
    expect(s.headTopRow).toBe(5);
    expect(s.upperPx).toBe(1300 + 50);
  });

  it('ignores specks thinner than 3 pixels for the outline', () => {
    const m = rider();
    m[2 * w + 50] = 1;
    expect(measureShape(m, w, h, 50).headTopRow).toBe(10);
  });

  it('clamps the split and handles an empty mask', () => {
    expect(measureShape(rider(), w, h, 500).upperPx).toBe(100 + 1200 + 800);
    expect(measureShape(emptyMask(w, h), w, h, 50)).toEqual({ upperPx: 0, headTopRow: null, upperWidthPx: null, centerX: null, centerY: null });
    expect(middleRow(rider(), w, h)).toBe((10 + 89) / 2);
    expect(middleRow(emptyMask(w, h), w, h)).toBeNull();
  });
});
