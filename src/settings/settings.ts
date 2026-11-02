/**
 * All user-tunable settings live in this one object. Defaults here; saved in localStorage.
 * Later phases add thresholds, smoothing window, marker size, etc.
 */
export interface Settings {
  /** Last chosen camera; null = pick the laptop camera automatically. */
  cameraDeviceId: string | null;
  /** Show the preview like a mirror (natural when the rider watches himself). */
  mirror: boolean;
  /** Framing guide overlay on/off. */
  showGuides: boolean;
  /** Setup tips panel open/closed. */
  showTips: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  cameraDeviceId: null,
  mirror: true,
  showGuides: true,
  showTips: true,
});

export const SETTINGS_STORAGE_KEY = 'aerocam.settings.v1';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parse stored JSON; unknown or wrongly-typed fields fall back to defaults. */
export function parseSettings(raw: string | null): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  if (raw === null) return settings;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return settings;
  }
  if (!isRecord(parsed)) return settings;

  const id = parsed['cameraDeviceId'];
  if (typeof id === 'string' && id.length > 0) settings.cameraDeviceId = id;
  if (typeof parsed['mirror'] === 'boolean') settings.mirror = parsed['mirror'];
  if (typeof parsed['showGuides'] === 'boolean') settings.showGuides = parsed['showGuides'];
  if (typeof parsed['showTips'] === 'boolean') settings.showTips = parsed['showTips'];
  return settings;
}

function browserStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(store: KeyValueStore | null = browserStorage()): Settings {
  try {
    return parseSettings(store?.getItem(SETTINGS_STORAGE_KEY) ?? null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings, store: KeyValueStore | null = browserStorage()): void {
  try {
    store?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: settings just won't persist.
  }
}
