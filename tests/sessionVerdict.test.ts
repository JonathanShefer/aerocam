import { describe, expect, it } from 'vitest';
import type { SessionRecord, SessionRow } from '../src/metrics/session';
import { dominantSlip, findPreviousSession, sessionVerdict } from '../src/metrics/sessionVerdict';
import type { Zone } from '../src/metrics/zones';

type Shape = { upPx?: number; sidePx?: number; widthPx?: number };

/** Rows from (zone, seconds, shape) runs; delta is 0 in green, 0.1 otherwise. */
function rows(...runs: [Zone | null, number, Shape?][]): SessionRow[] {
  const out: SessionRow[] = [];
  for (const [zone, secs, shape] of runs) {
    for (let i = 0; i < secs; i++) {
      out.push({ t: out.length, areaPx: 1000, areaM2: null, delta: zone === null ? null : zone === 'green' ? 0 : 0.1, zone, kind: zone ? 'aero' : null, ...shape });
    }
  }
  return out;
}

function record(id: string, startedAt: number, r: SessionRow[], extra: Partial<SessionRecord> = {}): SessionRecord {
  return { id, startedAt, durationS: r.length, targetId: 't1', targetName: 'Aero 1', metersPerPixel: null, rows: r, ...extra };
}

const HEAD_UP: Shape = { upPx: 12, sidePx: 0, widthPx: 0 };

describe('dominantSlip', () => {
  it('names the movement that most often took the rider out of green', () => {
    const r = rows(['green', 20], ['yellow', 5, HEAD_UP], ['red', 4, { upPx: 0, sidePx: 0, widthPx: 20 }]);
    expect(dominantSlip(r, null)).toBe('head-up');
  });

  it('uses the sign of sideways movement: negative is the rider\'s left', () => {
    expect(dominantSlip(rows(['red', 6, { upPx: 0, sidePx: -15, widthPx: 0 }]), null)).toBe('left');
  });

  it('ignores movements under the cue limit, green rows and too few seconds', () => {
    expect(dominantSlip(rows(['yellow', 10, { upPx: 2, sidePx: 0, widthPx: 3 }]), null)).toBeNull();
    expect(dominantSlip(rows(['green', 10, HEAD_UP]), null)).toBeNull();
    expect(dominantSlip(rows(['red', 2, HEAD_UP]), null)).toBeNull();
  });

  it('is null when the rows carry no movement data', () => {
    expect(dominantSlip(rows(['red', 10]), null)).toBeNull();
  });

  it('judges in metres when calibrated: 8 px at 1 mm/px is under the 1 cm head limit', () => {
    expect(dominantSlip(rows(['red', 5, { upPx: 8, sidePx: 0, widthPx: 0 }]), 0.001)).toBeNull();
    expect(dominantSlip(rows(['red', 5, { upPx: 12, sidePx: 0, widthPx: 0 }]), 0.001)).toBe('head-up');
  });
});

describe('findPreviousSession', () => {
  const now = record('now', 5000, rows(['green', 10]));
  const old = record('old', 1000, rows(['green', 10]));
  const newer = record('newer', 3000, rows(['green', 10]));

  it('picks the latest earlier finished session with the same target name', () => {
    expect(findPreviousSession([old, newer, now], now)?.id).toBe('newer');
  });

  it('skips other targets, unfinished sessions, later sessions and empty ones', () => {
    const other = record('other', 4000, rows(['green', 10]), { targetName: 'Aero 2' });
    const unfinished = record('unfinished', 4500, rows(['green', 10]), { inProgress: true });
    const later = record('later', 6000, rows(['green', 10]));
    const empty = record('empty', 4700, rows([null, 10]));
    expect(findPreviousSession([other, unfinished, later, empty, old], now)?.id).toBe('old');
    expect(findPreviousSession([other, unfinished, later, empty], now)).toBeNull();
  });

  it('has no previous ride for a session without a target', () => {
    expect(findPreviousSession([old], { ...now, targetName: null })).toBeNull();
  });
});

describe('sessionVerdict', () => {
  // 760 s green then 240 s red with the head up: 76% in position, first slip 12:40.
  const current = record('cur', 2000, rows(['green', 760], ['red', 240, HEAD_UP]));
  // 490 s green then 510 s red: 49% in position, first slip 8:10.
  const last = record('last', 1000, rows(['green', 490], ['red', 510]));

  it('states the tuck share, the first slip, the usual cause and the change vs the last ride', () => {
    expect(sessionVerdict(current, last)).toBe(
      'You held the tuck 76% (+27 vs last ride). First slip after 12:40 (last ride 8:10). Mostly: head up.',
    );
  });

  it('leaves out the comparison when there is no previous ride', () => {
    expect(sessionVerdict(current, null)).toBe('You held the tuck 76%. First slip after 12:40. Mostly: head up.');
  });

  it('says so when it is worse or the same', () => {
    expect(sessionVerdict(last, current)).toContain('(−27 vs last ride)');
    expect(sessionVerdict(current, current)).toContain('(same as last ride)');
  });

  it('handles a ride with no slip, with and without a slipping last ride', () => {
    const clean = record('clean', 3000, rows(['green', 300]));
    expect(sessionVerdict(clean, null)).toBe('You held the tuck 100%. You never slipped out of green.');
    expect(sessionVerdict(clean, last)).toBe('You held the tuck 100% (+51 vs last ride). You never slipped (last ride 8:10).');
    expect(sessionVerdict(last, clean)).toContain('(last ride: no slip)');
  });

  it('is empty when nothing was measured, and ignores a previous ride with nothing measured', () => {
    expect(sessionVerdict(record('x', 1, rows([null, 30])), null)).toBe('');
    expect(sessionVerdict(current, record('y', 1, rows([null, 30])))).toBe('You held the tuck 76%. First slip after 12:40. Mostly: head up.');
  });
});
