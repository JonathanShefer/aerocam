import { describe, expect, it } from 'vitest';
import { HoldTracker } from '../src/metrics/holdTracker';

/** Feed one zone every 100 ms for `ms`. */
function feed(h: HoldTracker, t0: number, ms: number, zone: 'green' | 'yellow' | 'red' | null, kind: 'aero' | 'basebar' | null = zone === null ? null : 'aero', onBreak = false): number {
  let t = t0;
  for (let i = 0; i < ms / 100; i++) {
    t += 100;
    h.add(t, zone, kind, onBreak);
  }
  return t;
}

describe('in-position run (time not red)', () => {
  it('counts green and yellow together and ends on red', () => {
    const h = new HoldTracker();
    let t = feed(h, 0, 100, 'green');
    t = feed(h, t, 10_000, 'green');
    t = feed(h, t, 5_000, 'yellow');
    expect(h.summary().currentInPositionRunMs).toBe(15_000);
    t = feed(h, t, 2_000, 'red');
    expect(h.summary().currentInPositionRunMs).toBe(0);
    feed(h, t, 3_000, 'yellow');
    const s = h.summary();
    expect(s.currentInPositionRunMs).toBe(3_000);
    expect(s.bestInPositionRunMs).toBe(15_000);
  });

  it('survives a short dropout, ends on a long one, a break or the base bar', () => {
    const h = new HoldTracker();
    let t = feed(h, 0, 100, 'green');
    t = feed(h, t, 4_000, 'green');
    t = feed(h, t, 2_000, null);
    t = feed(h, t, 1_000, 'green');
    expect(h.summary().currentInPositionRunMs).toBe(5_000);
    t = feed(h, t, 4_000, null);
    t = feed(h, t, 1_000, 'green');
    expect(h.summary().currentInPositionRunMs).toBe(1_000);
    t = feed(h, t, 1_000, null, null, true);
    expect(h.summary().currentInPositionRunMs).toBe(0);
    t = feed(h, t, 1_000, 'green');
    feed(h, t, 1_000, null, 'basebar');
    expect(h.summary().currentInPositionRunMs).toBe(0);
  });
});
