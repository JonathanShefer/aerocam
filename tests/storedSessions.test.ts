import { describe, expect, it } from 'vitest';
import { parseStoredSessions } from '../src/storage/sessions';

const row = (t: number) => ({ t, areaPx: 12000, areaM2: null, delta: 0.01, zone: 'green', kind: 'aero' });
const session = (id: string, startedAt: number, rows: number) => ({
  id,
  startedAt,
  durationS: rows,
  targetId: null,
  targetName: null,
  metersPerPixel: null,
  rows: Array.from({ length: rows }, (_, t) => row(t)),
});

describe('parseStoredSessions', () => {
  it('keeps every stored session, however many rows it has and wherever it sits in the list', () => {
    const list = parseStoredSessions([session('a', 1, 3600), session('b', 2, 44), session('c', 3, 1)]);
    expect(list.map((s) => s.id)).toEqual(['c', 'b', 'a']);
    expect(list.map((s) => s.rows.length)).toEqual([1, 44, 3600]);
  });

  it('still drops a malformed record', () => {
    expect(parseStoredSessions([{ id: '' }, session('a', 1, 2)]).map((s) => s.id)).toEqual(['a']);
  });
});
