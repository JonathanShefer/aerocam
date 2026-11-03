import { describe, expect, it } from 'vitest';
import { analyzeSession, SessionRecorder, sessionToCsv, slope, type SessionRow } from '../src/metrics/session';
import type { Zone } from '../src/metrics/zones';

/** Rows from (zone, delta, seconds) runs. */
function rows(...runs: [Zone | null, number, number][]): SessionRow[] {
  const out: SessionRow[] = [];
  for (const [zone, delta, secs] of runs) {
    for (let i = 0; i < secs; i++) out.push({ t: out.length, areaPx: 100_000, areaM2: 0.4, delta, zone });
  }
  return out;
}

describe('SessionRecorder', () => {
  it('keeps one row per second, the latest sample, and stops into a record', () => {
    const r = new SessionRecorder();
    r.start(1000, 1_700_000_000_000, 'pos-1', 'Aero 1');
    r.add(1000, { areaPx: 1, metersPerPixel: null, delta: 0, zone: 'green' });
    r.add(1500, { areaPx: 2, metersPerPixel: 0.002, delta: 0.01, zone: 'green' });
    r.add(2100, { areaPx: 3, metersPerPixel: 0.002, delta: 0.03, zone: 'yellow' });
    const rec = r.stop(3000, 's1')!;
    expect(rec.rows.map((x) => x.areaPx)).toEqual([2, 3]);
    expect(rec.rows[1]!.areaM2).toBeCloseTo(3 * 4e-6, 12);
    expect(rec).toMatchObject({ durationS: 2, targetName: 'Aero 1', metersPerPixel: 0.002, startedAt: 1_700_000_000_000 });
    expect(r.running).toBe(false);
  });
});

describe('analyzeSession', () => {
  it('splits the ride by position; perfect aero is green within aero time', () => {
    const r = rows(['green', 0, 30], ['yellow', 0.05, 10], [null, 0.2, 15], [null, 0.3, 5]);
    r.slice(40, 55).forEach((row) => (row.kind = 'basebar'));
    r.slice(55, 60).forEach((row) => (row.kind = 'climb'));
    const a = analyzeSession(r);
    expect(a.kindS).toEqual({ aero: 40, basebar: 15, climb: 5 });
    expect(a.perfectAero).toBeCloseTo(30 / 40, 10);
    expect(a.inPosition).toBe(1);
  });

  it('counts breaks apart from the riding time', () => {
    const r = rows(['green', 0, 30], [null, 0, 20], ['green', 0, 10], [null, 0, 5], ['red', 0.1, 10]);
    // 20 s and 5 s pauses are breaks; out-of-frame pauses are not.
    r.slice(30, 50).forEach((row) => (row.onBreak = true));
    const a = analyzeSession(r);
    expect(a.breaks).toBe(1);
    expect(a.breakS).toBe(20);
    expect(a.activeS).toBe(50);
    expect(a.inPosition).toBeCloseTo(40 / 50, 10);
  });


  it('zones, longest streak, first slip, recovery and score', () => {
    // 60 green, 10 yellow, 30 green, 5 red, 20 paused, 15 green
    const a = analyzeSession(rows(['green', 0, 60], ['yellow', 0.03, 10], ['green', 0, 30], ['red', 0.08, 5], [null, 0, 20], ['green', 0, 15]));
    expect(a.activeS).toBe(120);
    expect(a.green).toBeCloseTo(105 / 120, 10);
    expect(a.longestGreenS).toBe(60);
    expect(a.firstSlipS).toBe(60);
    expect(a.meanRecoveryS).toBeCloseTo((10 + 5) / 2, 10);
    expect(a.score).toBe(Math.round((100 * (105 + 5)) / 120));
    expect(a.inPosition).toBeCloseTo(115 / 120, 10);
    expect([a.breaks, a.breakS]).toEqual([0, 0]);
  });

  it('measures fatigue drift per 10 minutes and first vs last 10 minutes', () => {
    // Delta rises linearly by 1% every 10 minutes over 30 minutes, all counted.
    const r: SessionRow[] = Array.from({ length: 1800 }, (_, i) => ({ t: i, areaPx: 1, areaM2: null, delta: (i / 600) * 0.01, zone: 'green' }));
    const a = analyzeSession(r);
    expect(a.driftPer10Min).toBeCloseTo(0.01, 10);
    expect(a.first10).toBeCloseTo(0.005, 3);
    expect(a.last10).toBeCloseTo(0.025, 3);
    expect(a.spread).toBeGreaterThan(0);
  });

  it('handles an empty or all-paused session', () => {
    const a = analyzeSession(rows([null, 0, 30]));
    expect(a).toMatchObject({ activeS: 0, green: 0, inPosition: 0, breaks: 0, meanDelta: null, score: null, driftPer10Min: null, first10: null });
    expect(analyzeSession(rows(['green', 0.01, 120])).driftPer10Min).toBeNull(); // under 5 min
  });

  it('drift per direction: head creeping up 2 px per minute', () => {
    const r: SessionRow[] = Array.from({ length: 600 }, (_, i) => ({ t: i, areaPx: 1, areaM2: null, delta: 0, zone: 'green', upPx: (i / 60) * 2, sidePx: -3, widthPx: null }));
    const a = analyzeSession(r);
    expect(a.movement.up.driftPer10Min).toBeCloseTo(20, 6);
    expect(a.movement.side.mean).toBeCloseTo(-3, 10);
    expect(a.movement.side.driftPer10Min).toBeCloseTo(0, 10);
    expect(a.movement.width).toEqual({ mean: null, driftPer10Min: null });
  });

  it('slope of a straight line', () => {
    expect(slope([0, 1, 2, 3], [1, 3, 5, 7])).toBeCloseTo(2, 10);
    expect(slope([1], [1])).toBeNull();
  });
});

describe('SessionRecorder.snapshot', () => {
  it('copies the session so far without stopping it', () => {
    const r = new SessionRecorder();
    r.start(0, 1, null, null);
    r.add(500, { areaPx: 1, metersPerPixel: null, delta: 0, zone: 'green' });
    const snap = r.snapshot(1000, 's1')!;
    r.add(1500, { areaPx: 2, metersPerPixel: null, delta: 0, zone: 'green' });
    expect(snap.inProgress).toBe(true);
    expect(snap.rows).toHaveLength(1);
    expect(r.running).toBe(true);
    expect(r.stop(2000, 's1')!.rows).toHaveLength(2);
  });
});

describe('sessionToCsv', () => {
  it('writes a header and one line per second', () => {
    const csv = sessionToCsv({
      id: 's',
      startedAt: 0,
      durationS: 2,
      targetId: null,
      targetName: null,
      metersPerPixel: null,
      rows: [
        { t: 0, areaPx: 100, areaM2: 0.4, delta: 0.012345, zone: 'green', kind: 'aero' },
        { t: 1, areaPx: 0, areaM2: null, delta: null, zone: null, onBreak: true },
      ],
    });
    expect(csv).toBe(
      't_s,area_px,area_m2,delta_pct,zone,position,on_break,up_px,side_right_px,width_px\n0,100,0.4000,1.23,green,aero,0,,,\n1,0,,,paused,,1,,,\n',
    );
  });
});
