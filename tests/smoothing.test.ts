import { describe, expect, it } from 'vitest';
import { areaM2 } from '../src/metrics/area';
import { AreaTracker, HISTORY_MS, HISTORY_STEP_MS } from '../src/metrics/areaTracker';
import { RollingMedian } from '../src/metrics/smoothing';

describe('RollingMedian', () => {
  it('removes the pedal-stroke oscillation of a steady position', () => {
    // 30 fps for 3 s: 100 000 px ± 5 000 px with a 1 Hz "pedal stroke"
    const m = new RollingMedian(3000);
    let out = 0;
    for (let i = 0; i < 90; i++) {
      const t = (i * 1000) / 30;
      out = m.add(t, 100_000 + 5_000 * Math.sin(2 * Math.PI * (t / 1000)));
    }
    expect(Math.abs(out - 100_000)).toBeLessThan(300);
  });

  it('only uses the last window of samples', () => {
    const m = new RollingMedian(1000);
    m.add(0, 10);
    m.add(500, 10);
    expect(m.add(1000, 30)).toBe(20); // sample at t=0 dropped: [10, 30]
    expect(m.add(1600, 30)).toBe(30); // [30, 30]
    expect(m.count).toBe(2);
  });

  it('a step change shows up after half the window', () => {
    const m = new RollingMedian(3000);
    for (let t = 0; t < 3000; t += 100) m.add(t, 100);
    let t = 3000;
    let out = 100;
    while (out === 100) {
      out = m.add(t, 110);
      t += 100;
    }
    expect(t - 3000).toBeGreaterThan(1200);
    expect(t - 3000).toBeLessThan(1800);
  });

  it('a single sample is its own median; reset clears', () => {
    const m = new RollingMedian(3000);
    expect(m.add(0, 42)).toBe(42);
    m.reset();
    expect(m.count).toBe(0);
  });
});

describe('areaM2', () => {
  it('250 000 px at 1 mm/px = 0.25 m²', () => {
    expect(areaM2(250_000, 0.001)).toBeCloseTo(0.25, 12);
    expect(areaM2(0, 0.002)).toBe(0);
  });
});

describe('AreaTracker', () => {
  it('keeps a smoothed value and a history at fixed steps, capped in length', () => {
    const tracker = new AreaTracker(3000);
    for (let t = 0; t <= HISTORY_MS + 10_000; t += 25) tracker.add(t, 1000); // every 4th frame lands on a step
    const pts = tracker.points();
    expect(pts.length).toBeGreaterThan(HISTORY_MS / HISTORY_STEP_MS - 20);
    expect(pts.length).toBeLessThanOrEqual(HISTORY_MS / HISTORY_STEP_MS + 2);
    expect(pts[pts.length - 1]!.t - pts[0]!.t).toBeLessThanOrEqual(HISTORY_MS);
    expect(tracker.current()?.smoothPx).toBe(1000);
    tracker.reset();
    expect(tracker.points()).toHaveLength(0);
    expect(tracker.current()).toBeNull();
  });
});
