import { describe, expect, it } from 'vitest';
import {
  backToAuto,
  DEFAULT_SEGMENTATION,
  DEFAULT_SETTINGS,
  LIMITS_VERSION,
  loadSettings,
  parseSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  withTuning,
  zoneThresholds,
} from '../src/settings/settings';

function memoryStore(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('settings', () => {
  it('uses defaults when nothing stored or JSON is broken', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
  });

  it('ignores wrongly typed fields', () => {
    const s = parseSettings(JSON.stringify({ mirror: 'yes', showGuides: false, cameraDeviceId: 5 }));
    expect(s).toEqual({ ...DEFAULT_SETTINGS, showGuides: false });
  });

  it('round-trips through storage', () => {
    const store = memoryStore();
    const s = { ...DEFAULT_SETTINGS, cameraDeviceId: 'cam-1', mirror: false };
    saveSettings(s, store);
    expect(store.data.has(SETTINGS_STORAGE_KEY)).toBe(true);
    expect(loadSettings(store)).toEqual(s);
  });

  it('keeps valid segmentation numbers and rejects out-of-range ones', () => {
    const s = parseSettings(
      JSON.stringify({ segmentation: { sensitivity: 5, cleanupRadius: 99, usePersonMask: false, minColorDistance: 'x' } }),
    );
    expect(s.segmentation.sensitivity).toBe(5);
    expect(s.segmentation.cleanupRadius).toBe(DEFAULT_SETTINGS.segmentation.cleanupRadius);
    expect(s.segmentation.usePersonMask).toBe(false);
    expect(s.segmentation.minColorDistance).toBe(DEFAULT_SETTINGS.segmentation.minColorDistance);
  });

  it('accepts a valid ROI and drops a broken one', () => {
    const roi = { x: 0.1, y: 0.2, width: 0.5, height: 0.6 };
    expect(parseSettings(JSON.stringify({ roi })).roi).toEqual(roi);
    expect(parseSettings(JSON.stringify({ roi: { x: 0.8, y: 0, width: 0.5, height: 0.5 } })).roi).toBeNull();
    expect(parseSettings(JSON.stringify({ roi: 'all' })).roi).toBeNull();
  });

  it('accepts only known mask views', () => {
    expect(parseSettings(JSON.stringify({ maskView: 'debug' })).maskView).toBe('debug');
    expect(parseSettings(JSON.stringify({ maskView: 'rainbow' })).maskView).toBe('silhouette');
  });

  it('auto-tune is on by default and a stored choice is kept', () => {
    expect(DEFAULT_SETTINGS.segmentation.autoTune).toBe(true);
    expect(parseSettings(JSON.stringify({ segmentation: { autoTune: false } })).segmentation.autoTune).toBe(false);
    expect(parseSettings(JSON.stringify({ segmentation: { autoTune: 'no' } })).segmentation.autoTune).toBe(true);
  });

  it('drops fields that no longer exist (old showTips)', () => {
    expect(parseSettings(JSON.stringify({ showTips: false }))).toEqual(DEFAULT_SETTINGS);
  });

  it('applies a tuning result rounded and clamped to the slider range', () => {
    const seg = { ...DEFAULT_SEGMENTATION, sensitivity: 5 };
    expect(withTuning(seg, { lightnessWeight: 0.4, minColorDistance: 9.315 })).toEqual({
      ...seg,
      lightnessWeight: 0.4,
      minColorDistance: 9.3,
    });
    const extreme = withTuning(seg, { lightnessWeight: 0.01, minColorDistance: 99 });
    expect(extreme.lightnessWeight).toBe(0.1);
    expect(extreme.minColorDistance).toBe(40);
  });

  it('back to auto resets the sliders but keeps the AI person choices', () => {
    const manual = { ...DEFAULT_SEGMENTATION, autoTune: false, sensitivity: 6, usePersonMask: false, personThreshold: 0.7 };
    expect(backToAuto(manual)).toEqual({ ...DEFAULT_SEGMENTATION, usePersonMask: false, personThreshold: 0.7 });
  });

  it('keeps a valid marker size and smoothing window, rejects nonsense', () => {
    const ok = parseSettings(JSON.stringify({ markerSizeCm: 9.8, smoothingSeconds: 5 }));
    expect(ok.markerSizeCm).toBe(9.8);
    expect(ok.smoothingSeconds).toBe(5);
    const bad = parseSettings(JSON.stringify({ markerSizeCm: 0, smoothingSeconds: 'x' }));
    expect(bad.markerSizeCm).toBe(10);
    expect(bad.smoothingSeconds).toBe(3);
  });

  it('works with no storage at all', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS, null)).not.toThrow();
  });

  it('parses training settings: zones, cues, active target', () => {
    const s = parseSettings(
      JSON.stringify({ activeTargetId: 'pos-1', training: { yellowAbovePct: 3, redAbovePct: 8, cueVoice: true, fillOpacity: 5 } }),
    );
    expect(s.activeTargetId).toBe('pos-1');
    expect(s.training.yellowAbovePct).toBe(3);
    expect(s.training.redAbovePct).toBe(8);
    expect(s.training.cueVoice).toBe(true);
    expect(s.training.fillOpacity).toBe(0.6);
    expect(zoneThresholds(s.training)).toEqual({ yellowAbove: 0.03, redAbove: 0.08 });
  });

  it('resets zone limits when red does not start above yellow', () => {
    const s = parseSettings(JSON.stringify({ training: { yellowAbovePct: 6, redAbovePct: 4 } }));
    expect(s.training.yellowAbovePct).toBe(4);
    expect(s.training.redAbovePct).toBe(10);
  });

  it('keeps a valid guide card position and ignores a broken one', () => {
    expect(parseSettings(JSON.stringify({ coachPosition: { x: 0.2, y: 0.7 } })).coachPosition).toEqual({ x: 0.2, y: 0.7 });
    expect(parseSettings(JSON.stringify({ coachPosition: { x: 4, y: 0.7 } })).coachPosition).toBeNull();
    expect(parseSettings(JSON.stringify({ coachPosition: 'left' })).coachPosition).toBeNull();
  });

  it('keeps valid physics numbers and rejects nonsense', () => {
    const s = parseSettings(JSON.stringify({ physics: { cdaRef: 0.23, massKg: 900, crr: 'x' } }));
    expect(s.physics).toEqual({ ...DEFAULT_SETTINGS.physics, cdaRef: 0.23 });
  });

  it('parses calibration options; empty ones stay unused', () => {
    const s = parseSettings(
      JSON.stringify({
        calibration: {
          bikeName: 'Test bike',
          barWidthCm: 42,
          tyreSize: '700x25',
          extensionGapCm: 'x',
          saved: [{ kind: 'bar', a: { u: 0.4, v: 0.5 }, b: { u: 0.6, v: 0.5 }, lengthM: 0.42, cameraWidth: 1280, cameraHeight: 720 }, { kind: 'nope' }],
        },
      }),
    );
    expect(s.calibration.barWidthCm).toBe(42);
    expect(s.calibration.tyreSize).toBe('700x25');
    expect(s.calibration.extensionGapCm).toBeNull();
    expect(s.calibration.saved).toHaveLength(1);
    expect(s.calibration.useMarker).toBe(true);
  });

  it('fills in the Felt Shefer bike once, then respects what the rider saves', () => {
    const first = parseSettings(JSON.stringify({ calibration: { barWidthCm: null, tyreSize: '700x25' } }));
    expect(first.calibration.bikeName).toBe('Felt Shefer');
    expect([first.calibration.barWidthCm, first.calibration.extensionGapCm, first.calibration.padsWidthCm]).toEqual([44, 9, 31.5]);
    expect([first.calibration.tipsAheadCm, first.calibration.padsBehindCm]).toEqual([25, 4]);
    // Saved before the depths existed: they are added once.
    const named = parseSettings(JSON.stringify({ calibration: { bikeName: 'Felt Shefer', barWidthCm: 44 } }));
    expect([named.calibration.tipsAheadCm, named.calibration.padsBehindCm]).toEqual([25, 4]);
    expect(first.calibration.tyreSize).toBe('700x25');
    const later = parseSettings(JSON.stringify({ calibration: { bikeName: 'Felt Shefer', barWidthCm: 42, padsWidthCm: null } }));
    expect(later.calibration.barWidthCm).toBe(42);
    expect(later.calibration.padsWidthCm).toBeNull();
  });

  it('upgrades untouched old zone limits (2 / 5) to the upper-body defaults', () => {
    const s = parseSettings(JSON.stringify({ training: { yellowAbovePct: 2, redAbovePct: 5 } }));
    expect(s.training.yellowAbovePct).toBe(4);
    expect(s.training.redAbovePct).toBe(10);
    expect(s.training.limitsVersion).toBe(LIMITS_VERSION);
  });

  it('switches the out-of-green beep off once for settings saved before version 3', () => {
    expect(parseSettings(JSON.stringify({ training: { cueSound: true, limitsVersion: 2 } })).training.cueSound).toBe(false);
    expect(parseSettings(JSON.stringify({ training: { cueSound: true, limitsVersion: 3 } })).training.cueSound).toBe(true);
    expect(parseSettings(null).training.cueSound).toBe(false);
  });

  it('keeps limits the rider chose, old or new', () => {
    const old = parseSettings(JSON.stringify({ training: { yellowAbovePct: 3, redAbovePct: 6 } }));
    expect([old.training.yellowAbovePct, old.training.redAbovePct]).toEqual([3, 6]);
    const chosen = parseSettings(JSON.stringify({ training: { yellowAbovePct: 2, redAbovePct: 5, limitsVersion: 2 } }));
    expect([chosen.training.yellowAbovePct, chosen.training.redAbovePct]).toEqual([2, 5]);
  });
});
