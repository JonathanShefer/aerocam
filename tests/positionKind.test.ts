import { describe, expect, it } from 'vitest';
import { KIND_SWITCH_MS, KindTracker, MIN_KIND_MATCH, overlapScore, pickKind, RollingMax } from '../src/metrics/positionKind';
import { emptyMask, fillRect } from './helpers';
import { IDENTITY, translation } from '../src/vision/alignment';

describe('overlapScore', () => {
  // fillRect(mask, width, x0, y0, x1, y1): x1 / y1 exclusive.
  const rect = (x0: number, y0: number, x1: number, y1: number) => fillRect(emptyMask(100, 100), 100, x0, y0, x1, y1);

  it('is 1 for identical masks and 0 for disjoint ones', () => {
    const a = rect(20, 20, 60, 60);
    expect(overlapScore(a, a, 100, 100, IDENTITY)).toBe(1);
    expect(overlapScore(a, rect(70, 70, 90, 90), 100, 100, IDENTITY)).toBe(0);
    expect(overlapScore(emptyMask(100, 100), emptyMask(100, 100), 100, 100, IDENTITY)).toBe(0);
  });

  it('gives intersection over union of known areas', () => {
    // 40×40 vs the same shifted 10 px right: overlap 30×40 = 1200, union 50×40 = 2000.
    expect(overlapScore(rect(20, 20, 60, 60), rect(30, 20, 70, 60), 100, 100, IDENTITY)).toBeCloseTo(0.6, 10);
  });

  it('aligns the reference by the marker shift', () => {
    expect(overlapScore(rect(30, 25, 70, 65), rect(20, 20, 60, 60), 100, 100, translation(10, 5))).toBe(1);
  });

  it('compares a reference saved with the camera farther away', () => {
    // Saved 20×20 at scale 1, live 30×30 at 1.5× (camera closer): full overlap once scaled.
    expect(overlapScore(rect(30, 30, 60, 60), rect(20, 20, 40, 40), 100, 100, { scale: 1.5, dx: 0, dy: 0 })).toBe(1);
  });

  it('counts only the rows above the bars line', () => {
    // Same upper body above row 50, legs different below it.
    const live = fillRect(rect(30, 10, 70, 50), 100, 10, 50, 90, 90);
    const ref = fillRect(rect(30, 10, 70, 50), 100, 40, 50, 60, 90);
    expect(overlapScore(live, ref, 100, 100, IDENTITY, 50)).toBe(1);
    expect(overlapScore(live, ref, 100, 100, IDENTITY)).toBeLessThan(0.8);
  });
});

describe('pickKind', () => {
  it('stays aero without other positions or with poor matches', () => {
    expect(pickKind({ aero: 0.6 })).toBe('aero');
    expect(pickKind({ aero: 0.5, basebar: MIN_KIND_MATCH - 0.01 })).toBe('aero');
  });

  it('needs to beat the aero target by the margin', () => {
    expect(pickKind({ aero: 0.9, basebar: 0.91 })).toBe('aero');
    expect(pickKind({ aero: 0.7, basebar: 0.9 })).toBe('basebar');
  });

  it('takes the best of base bar and climbing', () => {
    expect(pickKind({ aero: 0.5, basebar: 0.86, climb: 0.9 })).toBe('climb');
    expect(pickKind({ aero: 0.5, basebar: 0.9, climb: 0.8 })).toBe('basebar');
  });

  it('uses the tunable match threshold (demo: sitting up on the pads matches the base bar 78 %)', () => {
    expect(pickKind({ aero: 0.61, basebar: 0.78 })).toBe('aero');
    expect(pickKind({ aero: 0.61, basebar: 0.78 }, 0.75)).toBe('basebar');
  });
});

describe('KindTracker', () => {
  it('switches only after the new kind wins for the whole switch time', () => {
    const k = new KindTracker();
    expect(k.update(0, 'basebar')).toBe('aero');
    expect(k.update(KIND_SWITCH_MS - 1, 'basebar')).toBe('aero');
    expect(k.update(KIND_SWITCH_MS, 'basebar')).toBe('basebar');
  });

  it('restarts the wait when the candidate drops out', () => {
    const k = new KindTracker();
    k.update(0, 'climb');
    k.update(1000, 'aero');
    k.update(1100, 'climb');
    expect(k.update(1100 + KIND_SWITCH_MS - 1, 'climb')).toBe('aero');
    expect(k.update(1100 + KIND_SWITCH_MS, 'climb')).toBe('climb');
    k.reset();
    expect(k.kind).toBe('aero');
  });
});

describe('RollingMax', () => {
  it('keeps the best value of the window, so a rocking match stays above the threshold', () => {
    const m = new RollingMax(1500);
    // Standing: the match swings 0.83–0.95 with each stroke.
    const swing = [0.92, 0.94, 0.83, 0.86, 0.86, 0.9, 0.95, 0.83];
    const out = swing.map((v, i) => m.add(i * 300, v));
    expect(Math.min(...out.slice(1))).toBeGreaterThanOrEqual(0.9);
    // Old peaks drop out after the window.
    expect(m.add(5000, 0.5)).toBe(0.5);
    m.reset();
    expect(m.add(0, 0.1)).toBe(0.1);
  });
});
