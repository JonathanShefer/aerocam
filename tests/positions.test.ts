import { describe, expect, it } from 'vitest';
import type { RecordedTarget } from '../src/metrics/targetRecorder';
import { comparePositions, detectionDiffers, parsePosition, positionFromRecording, type SavedPosition } from '../src/storage/positions';

const rec: RecordedTarget = {
  areaPx: 100_000,
  areaM2: 0.4,
  metersPerPixel: 0.002,
  cameraWidth: 1280,
  cameraHeight: 720,
  mask: new Uint8Array(4 * 3),
  maskWidth: 4,
  maskHeight: 3,
  markerCenter: { x: 1, y: 2 },
  frames: 450,
  upper: { splitRow: 1, areaPx: 50_000, areaM2: 0.2, headHeightPx: 120, widthPx: 300, centerXPx: 640 },
  steadiness: 0.008,
};

function pos(name: string, areaM2: number | null, areaPx: number, cameraWidth = 1280): SavedPosition {
  return { ...positionFromRecording({ ...rec, areaM2, areaPx, cameraWidth }, name, null), id: name };
}

describe('saved positions', () => {
  it('builds a position from a recording and survives validation', () => {
    const p = positionFromRecording(rec, '  Deep aero ', null, 1000);
    expect(p.name).toBe('Deep aero');
    expect(p.createdAt).toBe(1000);
    expect(parsePosition(p)).toEqual(p);
    expect(positionFromRecording(rec, '   ', null).name).toBe('Position');
  });

  it('keeps the position kind; older records without one are aero', () => {
    const base = positionFromRecording(rec, 'Base bar', null, 1000, 'basebar');
    expect(parsePosition(base)?.kind).toBe('basebar');
    const { kind: _drop, ...old } = positionFromRecording(rec, 'Old', null);
    expect(parsePosition(old)?.kind).toBe('aero');
    expect(parsePosition({ ...base, kind: 'sprint' })?.kind).toBe('aero');
  });

  it('drops malformed records', () => {
    const p = positionFromRecording(rec, 'A', null);
    expect(parsePosition(null)).toBeNull();
    expect(parsePosition({ ...p, mask: new Uint8Array(5) })).toBeNull();
    expect(parsePosition({ ...p, areaPx: -1 })).toBeNull();
    expect(parsePosition({ ...p, areaM2: 'x' })).toBeNull();
    expect(parsePosition({ ...p, markerCenter: 'x' })?.markerCenter).toBeNull();
  });

  it('compares in m² when all are calibrated, smallest first', () => {
    const { basis, rows } = comparePositions([pos('up', 0.44, 1), pos('aero', 0.4, 1), pos('mid', 0.42, 1)]);
    expect(basis).toBe('m2');
    expect(rows.map((r) => r.position.name)).toEqual(['aero', 'mid', 'up']);
    expect(rows[0]!.deltaVsBest).toBe(0);
    expect(rows[2]!.deltaVsBest).toBeCloseTo(0.1, 10);
  });

  it('falls back to pixels among the same resolution', () => {
    const { basis, rows } = comparePositions([pos('a', null, 110_000), pos('b', 0.4, 100_000), pos('other cam', null, 50_000, 640)]);
    expect(basis).toBe('px');
    expect(rows.map((r) => r.position.name)).toEqual(['b', 'a']);
    expect(rows[1]!.deltaVsBest).toBeCloseTo(0.1, 10);
    expect(comparePositions([]).rows).toEqual([]);
  });
});

describe('detection snapshot', () => {
  const base = { lightnessWeight: 0.4, minColorDistance: 10, sensitivity: 3.5, usePersonMask: true };

  it('flags settings far enough apart to move the silhouette edge', () => {
    expect(detectionDiffers(base, { ...base, minColorDistance: 11 })).toBe(false);
    expect(detectionDiffers(base, { ...base, lightnessWeight: 0.8 })).toBe(true);
    expect(detectionDiffers(base, { ...base, minColorDistance: 14 })).toBe(true);
    expect(detectionDiffers(base, { ...base, usePersonMask: false })).toBe(true);
  });

  it('is stored with the position and parsed back; junk becomes null', () => {
    const p = positionFromRecording(rec, 'A', null, 1, 'aero', base);
    expect(parsePosition(p)?.detection).toEqual(base);
    expect(parsePosition({ ...p, detection: { lightnessWeight: 'x' } })?.detection).toBeNull();
  });
});
