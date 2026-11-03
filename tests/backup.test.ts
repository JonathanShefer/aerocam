import { describe, expect, it } from 'vitest';
import type { RecordedTarget } from '../src/metrics/targetRecorder';
import { DEFAULT_SETTINGS } from '../src/settings/settings';
import { base64ToBytes, buildBackup, bytesToBase64, packMask, parseBackup, unpackMask } from '../src/storage/backup';
import { positionFromRecording } from '../src/storage/positions';
import { parseSession, parseSessionRow } from '../src/storage/sessions';

const rec: RecordedTarget = {
  areaPx: 100_000,
  areaM2: 0.4,
  metersPerPixel: 0.002,
  cameraWidth: 1280,
  cameraHeight: 720,
  mask: Uint8Array.from({ length: 7 * 5 }, (_, i) => (i % 3 === 0 ? 1 : 0)),
  maskWidth: 7,
  maskHeight: 5,
  markerCenter: { x: 1, y: 2 },
  frames: 450,
  upper: { splitRow: 2, areaPx: 50_000, areaM2: 0.2, headHeightPx: 120, widthPx: 300, centerXPx: 640 },
  steadiness: 0.008,
};

describe('mask packing', () => {
  it('packs 8 pixels per byte and back, including a partial last byte', () => {
    const packed = packMask(rec.mask);
    expect(packed.length).toBe(5); // 35 px → 5 bytes
    expect(unpackMask(packed, 35)).toEqual(rec.mask);
    expect(unpackMask(packed, 50)).toBeNull(); // wrong size
  });

  it('round-trips base64 and refuses junk', () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(base64ToBytes('not base64!')).toBeNull();
  });
});

describe('backup', () => {
  const session = {
    id: 'ses-1',
    startedAt: 1_700_000_000_000,
    durationS: 3,
    targetId: 'p1',
    targetName: 'Aero 1',
    metersPerPixel: 0.002,
    rows: [{ t: 0, areaPx: 100, areaM2: 0.0004, delta: 0.01, zone: 'green' as const, onBreak: false, kind: 'aero' as const, upPx: 1, sidePx: null, widthPx: 0 }],
  };

  it('restores positions (mask and snapshot), sessions and settings', async () => {
    const snapshot = new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    const p = { ...positionFromRecording(rec, 'Aero 1', snapshot, 1_700_000_000_000), id: 'p1' };
    const text = await buildBackup([p], [session], { ...DEFAULT_SETTINGS, theme: 'graphite' });
    const back = parseBackup(text);
    if ('error' in back) throw new Error(back.error);
    expect(back.skipped).toBe(0);
    expect(back.positions[0]!.mask).toEqual(rec.mask);
    expect(back.positions[0]!.steadiness).toBe(0.008);
    expect(new Uint8Array(await back.positions[0]!.snapshot!.arrayBuffer())).toEqual(Uint8Array.from([0xff, 0xd8, 0xff]));
    expect(back.sessions).toEqual([session]);
    expect(back.settings?.theme).toBe('graphite');
  });

  it('refuses files that are not backups and skips broken records', async () => {
    expect(parseBackup('{')).toHaveProperty('error');
    expect(parseBackup('{"format":"other"}')).toHaveProperty('error');
    const p = { ...positionFromRecording(rec, 'Aero 1', null), id: 'p1' };
    const doc = JSON.parse(await buildBackup([p], [session], DEFAULT_SETTINGS));
    doc.positions.push({ ...doc.positions[0], id: 'p2', mask: 'AAAA' }); // mask of the wrong size
    doc.sessions.push({ id: 7 });
    const back = parseBackup(JSON.stringify(doc));
    if ('error' in back) throw new Error(back.error);
    expect(back.positions.map((x) => x.id)).toEqual(['p1']);
    expect(back.sessions).toHaveLength(1);
    expect(back.skipped).toBe(2);
  });
});

describe('session validation', () => {
  it('drops malformed rows and keeps the good ones', () => {
    expect(parseSessionRow({ t: -1, areaPx: 1, zone: null })).toBeNull();
    expect(parseSessionRow({ t: 1.5, areaPx: 1, zone: null })).toBeNull();
    expect(parseSessionRow({ t: 1, areaPx: 1, zone: 'purple' })).toBeNull();
    expect(parseSessionRow({ t: 1, areaPx: 1, zone: null, delta: 'x' })).toMatchObject({ delta: null });
    const s = parseSession({ id: 'a', startedAt: 1, durationS: 2, rows: [{ t: 0, areaPx: 5, zone: 'red', delta: 0.2 }, 'junk'] });
    expect(s?.rows).toHaveLength(1);
    expect(s?.inProgress).toBeUndefined();
    expect(parseSession({ id: 'a', startedAt: 1, durationS: 2, rows: [], inProgress: true })?.inProgress).toBe(true);
  });
});
