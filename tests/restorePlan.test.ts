import { describe, expect, it } from 'vitest';
import type { SessionRecord, SessionRow } from '../src/metrics/session';
import { planRestore, positionBackupIsNewer, sessionBackupIsNewer } from '../src/storage/backup';

const row: SessionRow = { t: 0, areaPx: 1000, areaM2: null, delta: null, zone: null };
function session(over: Partial<SessionRecord>): SessionRecord {
  return { id: 's1', startedAt: 1000, durationS: 60, targetId: null, targetName: null, metersPerPixel: null, rows: [row, row], ...over };
}

describe('restore keeps the newer copy on an id clash', () => {
  it('positions: the backup wins only when it was created later', () => {
    expect(positionBackupIsNewer({ createdAt: 100 }, { createdAt: 100 })).toBe(false);
    expect(positionBackupIsNewer({ createdAt: 100 }, { createdAt: 50 })).toBe(false);
    expect(positionBackupIsNewer({ createdAt: 100 }, { createdAt: 200 })).toBe(true);
  });

  it('sessions: a finished copy beats one still in progress, and vice versa', () => {
    expect(sessionBackupIsNewer(session({ inProgress: true, durationS: 900 }), session({ durationS: 60 }))).toBe(true);
    expect(sessionBackupIsNewer(session({ durationS: 60 }), session({ inProgress: true, durationS: 900 }))).toBe(false);
  });

  it('sessions: otherwise more rows or a later end wins; identical keeps what is here', () => {
    expect(sessionBackupIsNewer(session({}), session({}))).toBe(false);
    expect(sessionBackupIsNewer(session({}), session({ rows: [row, row, row] }))).toBe(true);
    expect(sessionBackupIsNewer(session({}), session({ durationS: 61 }))).toBe(true);
    expect(sessionBackupIsNewer(session({ rows: [row, row, row], durationS: 90 }), session({}))).toBe(false);
  });

  it('plans which records to write and counts the newer ones kept', () => {
    const existingSessions = [session({ id: 'a', durationS: 120, rows: [row, row, row] }), session({ id: 'b', inProgress: true })];
    const backupSessions = [session({ id: 'a' }), session({ id: 'b', durationS: 300 }), session({ id: 'c' })];
    const plan = planRestore([{ id: 'p', createdAt: 5 }], existingSessions, {
      positions: [
        { id: 'p', createdAt: 5 },
        { id: 'q', createdAt: 1 },
      ],
      sessions: backupSessions,
    });
    expect(plan.positions.map((p) => p.id)).toEqual(['q']);
    expect(plan.sessions.map((s) => s.id)).toEqual(['b', 'c']);
    expect(plan.keptNewer).toBe(2);
  });
});
