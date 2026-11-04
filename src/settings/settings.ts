import type { NormalizedRect } from '../vision/roi';

/**
 * All user-tunable settings live in this one object. Defaults here; saved in localStorage.
 */

export type MaskView = 'silhouette' | 'background' | 'person' | 'debug';
export const MASK_VIEWS: readonly MaskView[] = ['silhouette', 'background', 'person', 'debug'];

export type ThemeId = 'midnight' | 'warm' | 'graphite' | 'arctic' | 'indigo';
/** The color themes, in picker order: name, light/dark, accent for the swatch. */
export const THEMES: readonly { id: ThemeId; name: string; dark: boolean; accent: string }[] = [
  { id: 'midnight', name: 'Midnight Tech', dark: true, accent: '#2563eb' },
  { id: 'warm', name: 'Warm Tech Blue', dark: false, accent: '#2563eb' },
  { id: 'graphite', name: 'Graphite', dark: true, accent: '#0071e3' },
  { id: 'arctic', name: 'Arctic Frost', dark: false, accent: '#0369a1' },
  { id: 'indigo', name: 'Indigo Dusk', dark: true, accent: '#4f46e5' },
];

export interface SegmentationSettings {
  /** Tune lightness weight and min color difference from the image; off once a slider is moved. */
  autoTune: boolean;
  /** Threshold in multiples of each pixel's own noise. */
  sensitivity: number;
  /** Lab distance below which a pixel always counts as background. */
  minColorDistance: number;
  /** Weight of lightness vs. color: lower ignores shadows more. */
  lightnessWeight: number;
  /** Open/close radius in processing pixels (640-wide frame). */
  cleanupRadius: number;
  /** Enclosed holes up to this fraction of the frame get filled. */
  maxHoleFraction: number;
  /** Add MediaPipe's person mask to the background-difference mask. */
  usePersonMask: boolean;
  /** Person-mask confidence above which a pixel is "person". */
  personThreshold: number;
  /** Let the clean plate follow slow light changes during a long ride. */
  adaptBackground: boolean;
}

export interface TrainingSettings {
  /** Delta vs. target (%) above which the silhouette turns yellow. */
  yellowAbovePct: number;
  /** Delta vs. target (%) above which it turns red. */
  redAbovePct: number;
  /** Opacity of the silhouette fill (0..1). */
  fillOpacity: number;
  /** Strong red on the pixels outside the target silhouette (head up, elbow out). */
  showWhy: boolean;
  /** Thin outline of the target silhouette. */
  showTargetOutline: boolean;
  /** Dashed lines on the video where the yellow and the red zone start (the target grown by each limit). */
  showLimitLines: boolean;
  /** Beep after N seconds out of green. */
  cueSound: boolean;
  /** Short spoken cue (on-device voice only). */
  cueVoice: boolean;
  cueAfterSeconds: number;
  /** Show both open hands (10 fingers) to start recording a target, hands-free. */
  gestureStart: boolean;
  /** Beep each countdown second, at the start and end of a recording. */
  countdownBeeps: boolean;
  /** Judge zones on the upper body (above the bars; legs ignored) or the whole silhouette. */
  zoneBasis: 'upper' | 'whole';
  /** Recognise base bar / climbing from saved positions of those kinds. */
  detectPositions: boolean;
  /** Base bar counts as red (out of position); off = counted apart, like climbing. */
  baseBarRed: boolean;
  /** Upper-body match (%) a saved base bar / climbing position needs to be recognised. */
  kindMatchPct: number;
  /** Which defaults the zone limits were saved under (see LIMITS_VERSION); not shown in the UI. */
  limitsVersion: number;
}

/**
 * 2: limits doubled for the upper body (the same head lift is about twice the % of the smaller
 * upper-body area). Limits saved under version 1 that were never moved from 2 / 5 are upgraded.
 * 3: the out-of-green beep defaults off (it went off while setting up); switched off once for
 * settings saved before.
 */
export const LIMITS_VERSION = 3;
const V1_LIMITS = { yellowAbovePct: 2, redAbovePct: 5 } as const;

export interface PhysicsSettings {
  /** CdA of the target position, m² (ideally from a field test). */
  cdaRef: number;
  /** Air density, kg/m³. */
  rho: number;
  /** Rider + bike, kg. */
  massKg: number;
  crr: number;
  /** Speed at which watts lost / saved are shown, km/h. */
  refSpeedKmh: number;
  /** Power at which speed gained is shown, W. */
  refPowerW: number;
}

export const DEFAULT_PHYSICS: Readonly<PhysicsSettings> = Object.freeze({
  cdaRef: 0.25,
  rho: 1.2,
  massKg: 85,
  crr: 0.004,
  refSpeedKmh: 35,
  refPowerW: 250,
});

export const PHYSICS_RANGES = {
  cdaRef: { min: 0.12, max: 0.6, step: 0.001 },
  rho: { min: 0.9, max: 1.4, step: 0.01 },
  massKg: { min: 40, max: 160, step: 0.5 },
  crr: { min: 0.001, max: 0.015, step: 0.0005 },
  refSpeedKmh: { min: 15, max: 60, step: 0.5 },
  refPowerW: { min: 50, max: 600, step: 5 },
} as const;

/** Bike profile and calibration options; anything left empty is simply not used. */
export interface CalibrationSettings {
  /** Name of the bike these lengths belong to (shown in Settings). */
  bikeName: string;
  /** Use the printed ArUco marker when it is seen. */
  useMarker: boolean;
  barWidthCm: number | null;
  /** Across both arm-rest pads, outer edge to outer edge. */
  padsWidthCm: number | null;
  /** How far the extension tips (shifters) stick out in front of the base bar, cm, seen from above. */
  tipsAheadCm: number | null;
  /** How far the arm-pad centres sit behind the base bar, cm, seen from above. */
  padsBehindCm: number | null;
  /** The camera's lens, learned from the picture: focal length as a share of the frame width. */
  focalPerWidth: number | null;
  /** Front tyre as printed, e.g. "700x25"; empty = not used. */
  tyreSize: string;
  extensionGapCm: number | null;
  /** Keep clicked references between sessions (camera always on its floor mark). */
  keepBetweenSessions: boolean;
  /** Camera lens to the bars, cm (for the depth correction); null = no correction. */
  cameraToBarsCm: number | null;
  /** How far the head and shoulders sit behind the bars, cm; null = no correction. */
  bodyBehindBarsCm: number | null;
  /** Clicked references kept between sessions (only when keepBetweenSessions). */
  saved: SavedReference[];
}

export interface SavedReference {
  kind: 'bar' | 'pads' | 'wheel' | 'gap' | 'ruler';
  a: { u: number; v: number };
  b: { u: number; v: number };
  lengthM: number;
  cameraWidth: number;
  cameraHeight: number;
}

export const DEFAULT_CALIBRATION: Readonly<CalibrationSettings> = Object.freeze({
  bikeName: '',
  useMarker: true,
  barWidthCm: null,
  padsWidthCm: null,
  tipsAheadCm: null,
  padsBehindCm: null,
  focalPerWidth: null,
  tyreSize: '',
  extensionGapCm: null,
  keepBetweenSessions: false,
  cameraToBarsCm: null,
  bodyBehindBarsCm: null,
  saved: [],
});

/**
 * The rider's own bike, measured 2026-11-03: filled in once for settings saved before the bike
 * profile had a name (an empty field the rider clears later stays empty).
 */
export const FELT_SHEFER = {
  bikeName: 'Felt Shefer',
  barWidthCm: 44,
  extensionGapCm: 9,
  padsWidthCm: 31.5,
  // From above: pad front edge right over the base bar, pads 8 cm deep; shifters 25 cm ahead of the pad edge.
  tipsAheadCm: 25,
  padsBehindCm: 4,
} as const;

export const CALIBRATION_RANGES = {
  barWidthCm: { min: 20, max: 60, step: 0.1 },
  padsWidthCm: { min: 15, max: 60, step: 0.1 },
  tipsAheadCm: { min: 0, max: 80, step: 0.5 },
  padsBehindCm: { min: 0, max: 40, step: 0.5 },
  extensionGapCm: { min: 1, max: 30, step: 0.1 },
  cameraToBarsCm: { min: 80, max: 600, step: 1 },
  bodyBehindBarsCm: { min: 0, max: 100, step: 1 },
} as const;

function parseCalibration(value: unknown): CalibrationSettings {
  const c: CalibrationSettings = { ...DEFAULT_CALIBRATION, saved: [] };
  if (!isRecord(value)) return c;
  if (typeof value['useMarker'] === 'boolean') c.useMarker = value['useMarker'];
  if (typeof value['keepBetweenSessions'] === 'boolean') c.keepBetweenSessions = value['keepBetweenSessions'];
  if (typeof value['tyreSize'] === 'string') c.tyreSize = value['tyreSize'].slice(0, 20);
  if (typeof value['bikeName'] === 'string') c.bikeName = value['bikeName'].slice(0, 40);
  const focal = value['focalPerWidth'];
  // A webcam lens is roughly 0.4 (wide) to 2 (narrow) frame widths.
  if (typeof focal === 'number' && Number.isFinite(focal) && focal >= 0.3 && focal <= 2.5) c.focalPerWidth = focal;
  for (const key of Object.keys(CALIBRATION_RANGES) as (keyof typeof CALIBRATION_RANGES)[]) {
    const v = value[key];
    const { min, max } = CALIBRATION_RANGES[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) c[key] = v;
  }
  const saved = value['saved'];
  if (Array.isArray(saved)) {
    // A NaN or zero length here would poison the combined scale and every m² after it.
    const unit = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
    const uv = (p: unknown) => isRecord(p) && unit(p['u']) && unit(p['v']);
    const positive = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0;
    c.saved = saved
      .filter(
        (r): r is SavedReference =>
          isRecord(r) &&
          ['bar', 'pads', 'wheel', 'gap', 'ruler'].includes(r['kind'] as string) &&
          uv(r['a']) &&
          uv(r['b']) &&
          positive(r['lengthM']) &&
          (r['lengthM'] as number) < 5 &&
          positive(r['cameraWidth']) &&
          positive(r['cameraHeight']),
      )
      .slice(0, 20);
  }
  if (!('bikeName' in value)) {
    c.bikeName = FELT_SHEFER.bikeName;
    c.barWidthCm ??= FELT_SHEFER.barWidthCm;
    c.extensionGapCm ??= FELT_SHEFER.extensionGapCm;
    c.padsWidthCm ??= FELT_SHEFER.padsWidthCm;
  }
  // The depths came a little later: added once to the Felt Shefer profile.
  if (c.bikeName === FELT_SHEFER.bikeName && !('tipsAheadCm' in value)) {
    c.tipsAheadCm ??= FELT_SHEFER.tipsAheadCm;
    c.padsBehindCm ??= FELT_SHEFER.padsBehindCm;
  }
  return c;
}

export interface Settings {
  /** Last chosen camera; null = pick the laptop camera automatically. */
  cameraDeviceId: string | null;
  /** Show the preview like a mirror (natural when the rider watches himself). */
  mirror: boolean;
  /** Framing guide overlay on/off. */
  showGuides: boolean;
  /** Mask overlay on/off. */
  showMask: boolean;
  /** Which mask the overlay shows. */
  maskView: MaskView;
  /** Region of interest in raw video coords (0..1); null = whole frame. */
  roi: NormalizedRect | null;
  segmentation: SegmentationSettings;
  /** Black square of the printed ArUco marker, measured with a ruler (cm). */
  markerSizeCm: number;
  /** Rolling-median window for the area (s). */
  smoothingSeconds: number;
  training: TrainingSettings;
  /** Saved position used as the target; null = none. */
  activeTargetId: string | null;
  /** Watts / speed model (every CdA shown is an estimate). */
  physics: PhysicsSettings;
  /** Color theme of the whole app. */
  theme: ThemeId;
  calibration: CalibrationSettings;
}

export const DEFAULT_SEGMENTATION: Readonly<SegmentationSettings> = Object.freeze({
  autoTune: true,
  sensitivity: 3.5,
  minColorDistance: 10,
  lightnessWeight: 0.4,
  cleanupRadius: 2,
  maxHoleFraction: 0.002,
  usePersonMask: true,
  personThreshold: 0.5,
  adaptBackground: true,
});

export const DEFAULT_TRAINING: Readonly<TrainingSettings> = Object.freeze({
  yellowAbovePct: 4,
  redAbovePct: 10,
  fillOpacity: 0.6,
  showWhy: true,
  showTargetOutline: true,
  showLimitLines: false,
  cueSound: false,
  cueVoice: false,
  cueAfterSeconds: 5,
  gestureStart: true,
  countdownBeeps: true,
  zoneBasis: 'upper',
  detectPositions: true,
  baseBarRed: false,
  kindMatchPct: 85,
  limitsVersion: LIMITS_VERSION,
});

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  cameraDeviceId: null,
  mirror: true,
  showGuides: true,
  showMask: true,
  maskView: 'silhouette',
  roi: null,
  segmentation: DEFAULT_SEGMENTATION,
  markerSizeCm: 10,
  smoothingSeconds: 3,
  training: DEFAULT_TRAINING,
  activeTargetId: null,
  theme: 'indigo',
  physics: DEFAULT_PHYSICS,
  calibration: DEFAULT_CALIBRATION,
});

/** Allowed range for the calibration / smoothing numbers. */
export const MEASUREMENT_RANGES = {
  markerSizeCm: { min: 2, max: 40, step: 0.1 },
  smoothingSeconds: { min: 0.5, max: 10, step: 0.5 },
} as const;

/** Allowed range for each numeric segmentation setting (also used by the sliders). */
export const SEGMENTATION_RANGES = {
  sensitivity: { min: 1.5, max: 8, step: 0.5 },
  minColorDistance: { min: 3, max: 40, step: 1 },
  lightnessWeight: { min: 0.1, max: 1, step: 0.05 },
  cleanupRadius: { min: 0, max: 6, step: 1 },
  maxHoleFraction: { min: 0, max: 0.02, step: 0.001 },
  personThreshold: { min: 0.1, max: 0.9, step: 0.05 },
} as const;

/** Allowed range for each numeric training setting. */
export const TRAINING_RANGES = {
  yellowAbovePct: { min: 0.5, max: 10, step: 0.5 },
  redAbovePct: { min: 1, max: 20, step: 0.5 },
  fillOpacity: { min: 0.2, max: 0.9, step: 0.05 },
  cueAfterSeconds: { min: 1, max: 30, step: 1 },
  kindMatchPct: { min: 70, max: 98, step: 1 },
} as const;

export const SETTINGS_STORAGE_KEY = 'aerocam.settings.v1';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(src: Record<string, unknown>, key: keyof typeof SEGMENTATION_RANGES, fallback: number): number {
  const v = src[key];
  const { min, max } = SEGMENTATION_RANGES[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}

function parseRoi(value: unknown): NormalizedRect | null {
  if (!isRecord(value)) return null;
  const { x, y, width, height } = value;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') {
    return null;
  }
  const inUnit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
  if (![x, y, width, height].every(inUnit) || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) {
    return null;
  }
  return { x, y, width, height };
}

function parseSegmentation(value: unknown): SegmentationSettings {
  const d = DEFAULT_SEGMENTATION;
  if (!isRecord(value)) return { ...d };
  return {
    autoTune: typeof value['autoTune'] === 'boolean' ? value['autoTune'] : d.autoTune,
    sensitivity: readNumber(value, 'sensitivity', d.sensitivity),
    minColorDistance: readNumber(value, 'minColorDistance', d.minColorDistance),
    lightnessWeight: readNumber(value, 'lightnessWeight', d.lightnessWeight),
    cleanupRadius: readNumber(value, 'cleanupRadius', d.cleanupRadius),
    maxHoleFraction: readNumber(value, 'maxHoleFraction', d.maxHoleFraction),
    usePersonMask: typeof value['usePersonMask'] === 'boolean' ? value['usePersonMask'] : d.usePersonMask,
    personThreshold: readNumber(value, 'personThreshold', d.personThreshold),
    adaptBackground: typeof value['adaptBackground'] === 'boolean' ? value['adaptBackground'] : d.adaptBackground,
  };
}

function parseTraining(value: unknown): TrainingSettings {
  const t: TrainingSettings = { ...DEFAULT_TRAINING };
  if (!isRecord(value)) return t;
  for (const key of ['yellowAbovePct', 'redAbovePct', 'fillOpacity', 'cueAfterSeconds', 'kindMatchPct'] as const) {
    const v = value[key];
    const { min, max } = TRAINING_RANGES[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) t[key] = v;
  }
  for (const key of ['showWhy', 'showTargetOutline', 'showLimitLines', 'cueSound', 'cueVoice', 'gestureStart', 'countdownBeeps', 'detectPositions', 'baseBarRed'] as const) {
    const v = value[key];
    if (typeof v === 'boolean') t[key] = v;
  }
  if (value['zoneBasis'] === 'upper' || value['zoneBasis'] === 'whole') t.zoneBasis = value['zoneBasis'];
  const untouchedV1 =
    value['limitsVersion'] === undefined &&
    t.yellowAbovePct === V1_LIMITS.yellowAbovePct &&
    t.redAbovePct === V1_LIMITS.redAbovePct;
  if (untouchedV1) {
    t.yellowAbovePct = DEFAULT_TRAINING.yellowAbovePct;
    t.redAbovePct = DEFAULT_TRAINING.redAbovePct;
  }
  const savedVersion = value['limitsVersion'];
  if (typeof savedVersion !== 'number' || savedVersion < 3) t.cueSound = false;
  t.limitsVersion = LIMITS_VERSION;
  // Red must start above yellow.
  if (t.redAbovePct <= t.yellowAbovePct) {
    t.yellowAbovePct = DEFAULT_TRAINING.yellowAbovePct;
    t.redAbovePct = DEFAULT_TRAINING.redAbovePct;
  }
  return t;
}

/** Zone limits as fractions, for the classifier. */
export function zoneThresholds(t: TrainingSettings): { yellowAbove: number; redAbove: number } {
  return { yellowAbove: t.yellowAbovePct / 100, redAbove: t.redAbovePct / 100 };
}

/** Parse stored JSON; unknown, out-of-range or wrongly-typed fields fall back to defaults. */
export function parseSettings(raw: string | null): Settings {
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    segmentation: { ...DEFAULT_SEGMENTATION },
    training: { ...DEFAULT_TRAINING },
  };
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
  if (typeof parsed['showMask'] === 'boolean') settings.showMask = parsed['showMask'];
  const view = parsed['maskView'];
  if (typeof view === 'string' && (MASK_VIEWS as readonly string[]).includes(view)) settings.maskView = view as MaskView;
  settings.roi = parseRoi(parsed['roi']);
  settings.segmentation = parseSegmentation(parsed['segmentation']);
  settings.training = parseTraining(parsed['training']);
  settings.calibration = parseCalibration(parsed['calibration']);
  settings.physics = { ...DEFAULT_PHYSICS };
  const phys = parsed['physics'];
  if (isRecord(phys)) {
    for (const key of Object.keys(PHYSICS_RANGES) as (keyof PhysicsSettings)[]) {
      const v = phys[key];
      const { min, max } = PHYSICS_RANGES[key];
      if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) settings.physics[key] = v;
    }
  }
  const targetId = parsed['activeTargetId'];
  if (typeof targetId === 'string' && targetId.length > 0) settings.activeTargetId = targetId;
  const theme = parsed['theme'];
  if (THEMES.some((t) => t.id === theme)) settings.theme = theme as ThemeId;
  for (const key of ['markerSizeCm', 'smoothingSeconds'] as const) {
    const v = parsed[key];
    const { min, max } = MEASUREMENT_RANGES[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) settings[key] = v;
  }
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
    return parseSettings(null);
  }
}

export function saveSettings(settings: Settings, store: KeyValueStore | null = browserStorage()): void {
  try {
    store?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: settings just won't persist.
  }
}

/** Apply a tuning result: rounded to slider precision and kept inside the slider range. */
export function withTuning(
  seg: SegmentationSettings,
  tuned: { lightnessWeight: number; minColorDistance: number },
): SegmentationSettings {
  const clamp = (key: 'lightnessWeight' | 'minColorDistance', v: number) =>
    Math.min(SEGMENTATION_RANGES[key].max, Math.max(SEGMENTATION_RANGES[key].min, v));
  return {
    ...seg,
    lightnessWeight: clamp('lightnessWeight', Math.round(tuned.lightnessWeight * 100) / 100),
    minColorDistance: clamp('minColorDistance', Math.round(tuned.minColorDistance * 10) / 10),
  };
}

/** Back to automatic: auto-tune on, manual sliders at defaults, AI person choices kept. */
export function backToAuto(seg: SegmentationSettings): SegmentationSettings {
  return { ...DEFAULT_SEGMENTATION, usePersonMask: seg.usePersonMask, personThreshold: seg.personThreshold, adaptBackground: seg.adaptBackground };
}
