import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, parseSettings, saveSettings, SETTINGS_STORAGE_KEY } from '../src/settings/settings';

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

  it('works with no storage at all', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS, null)).not.toThrow();
  });
});
