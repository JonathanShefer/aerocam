import type { UV } from '../vision/roi';

/** What a known length in the picture was: the bike's own rulers, or anything typed by hand. */
export type ReferenceKind = 'bar' | 'pads' | 'wheel' | 'gap' | 'ruler';

export const REFERENCE_LABELS: Record<ReferenceKind, string> = {
  bar: 'Base bar',
  pads: 'Arm pads',
  wheel: 'Front wheel',
  gap: 'Extension tips',
  ruler: 'Ruler',
};

/** Where to measure with a tape (settings) and where to click on the frozen frame. */
export const REFERENCE_HELP: Record<ReferenceKind, { measure: string; click: string }> = {
  bar: {
    measure: 'Tape across the base bar (the horizontal bar the extensions bolt to), outer end to outer end, including bar-end plugs.',
    click: 'Click the very left end of the base bar, then the very right end, where it meets the air.',
  },
  pads: {
    measure: 'Across both arm-rest pads, outer edge to outer edge. They sit near the elbows, so this ruler is close to the body plane.',
    click: 'Before you get on (elbows hide them): click the outer edge of the left pad, then the outer edge of the right one.',
  },
  wheel: {
    measure: 'Type the tyre size printed on the front tyre (e.g. 700x25 or 25-622); the outer wheel height is worked out from it.',
    click: 'Click the top of the front tyre, then the bottom where it touches the trainer or floor.',
  },
  gap: {
    measure: 'Across the two extension tips at the shifters, outer edge to outer edge, in cm. Short, so it counts little in the result.',
    click: 'Click the outer edge of the left extension tip, then the outer edge of the right one.',
  },
  ruler: {
    measure: 'Any straight ruler or stick of known length, held level across the front of the bike at bar height.',
    click: 'Click one end of the ruler, then the other.',
  },
};

/** Two clicked ends of a known length, in normalized raw-video coordinates. */
export interface Reference {
  kind: ReferenceKind;
  a: UV;
  b: UV;
  lengthM: number;
}

/** One estimate of meters per camera pixel, and how long its ruler was in pixels. */
export interface ScaleSource {
  id: string;
  label: string;
  metersPerPixel: number;
  /** Ruler length in camera px: the edge is uncertain by about 1 px, so longer = more precise. */
  lengthPx: number;
}

export interface CombinedScale {
  metersPerPixel: number;
  sources: (ScaleSource & { deviation: number })[];
  /** Largest disagreement of a source with the combined value (0.02 = 2%). */
  maxDeviation: number;
}

/** Agreement limit: beyond this the camera moved, a marker is tilted or a length is wrong. */
export const AGREEMENT_LIMIT = 0.02;

/** Camera lens to the base bar when the rider has not measured it, m (the middle of the 1.5–2.5 m setup). */
export const DEFAULT_CAMERA_TO_BARS_M = 2;

/**
 * Every scale is stated in the base bar's plane (where the marker is taped). A ruler `aheadM` closer
 * to the camera (negative = behind the bar) looks bigger by D / (D − ahead), so its m-per-px is
 * scaled back by that much. Rulers implausibly close to the lens are left as they are.
 */
export function toBarPlane(metersPerPixel: number, aheadM: number, cameraToBarsM: number): number {
  const fromLens = cameraToBarsM - aheadM;
  if (!(cameraToBarsM > 0) || fromLens < 0.3) return metersPerPixel;
  return (metersPerPixel * cameraToBarsM) / fromLens;
}

/** Scale from two clicked ends, moved to the base bar plane; null when too short to mean anything. */
export function referenceSource(
  ref: Reference,
  cameraWidth: number,
  cameraHeight: number,
  id: string,
  depth: { aheadM: number; cameraToBarsM: number } = { aheadM: 0, cameraToBarsM: DEFAULT_CAMERA_TO_BARS_M },
): ScaleSource | null {
  const px = Math.hypot((ref.b.u - ref.a.u) * cameraWidth, (ref.b.v - ref.a.v) * cameraHeight);
  if (px < 10 || !(ref.lengthM > 0)) return null;
  const metersPerPixel = toBarPlane(ref.lengthM / px, depth.aheadM, depth.cameraToBarsM);
  return { id, label: REFERENCE_LABELS[ref.kind], metersPerPixel, lengthPx: px };
}

/**
 * Weighted mean of every available source. A ruler of L px is off by about 1/L, so its weight is
 * L² (inverse variance): a 290 px base bar counts about 45× more than a 43 px extension gap.
 */
export function combineScales(sources: readonly ScaleSource[]): CombinedScale | null {
  const usable = sources.filter((s) => s.metersPerPixel > 0 && s.lengthPx > 0);
  if (usable.length === 0) return null;
  let sum = 0;
  let weights = 0;
  for (const s of usable) {
    const w = s.lengthPx * s.lengthPx;
    sum += w * s.metersPerPixel;
    weights += w;
  }
  const mpp = sum / weights;
  const withDev = usable.map((s) => ({ ...s, deviation: s.metersPerPixel / mpp - 1 }));
  return { metersPerPixel: mpp, sources: withDev, maxDeviation: Math.max(...withDev.map((s) => Math.abs(s.deviation))) };
}

/**
 * Outer wheel diameter from a tyre size: "700x25", "700×25c", "25-622" (ETRTO), "650b x 28".
 * Diameter ≈ bead seat diameter + 2 × tyre width.
 */
export function wheelDiameterMm(tyre: string): number | null {
  const t = tyre.trim().toLowerCase().replace(/×/g, 'x').replace(/\s+/g, '');
  const etrto = /^(\d{2})-(\d{3})$/.exec(t);
  if (etrto) return Number(etrto[2]) + 2 * Number(etrto[1]);
  const m = /^(700|650b|650)c?x(\d{2})c?$/.exec(t);
  if (!m) return null;
  const bead = m[1] === '700' ? 622 : m[1] === '650b' ? 584 : 571;
  return bead + 2 * Number(m[2]);
}

/**
 * The body sits behind the bars, farther from the camera, so it looks smaller than the marker scale
 * says: lengths measured there are multiplied by (D + d) / D. 1 when either distance is unknown.
 */
export function depthFactor(cameraToBarsCm: number | null, bodyBehindBarsCm: number | null): number {
  if (cameraToBarsCm === null || bodyBehindBarsCm === null || cameraToBarsCm <= 0) return 1;
  return (cameraToBarsCm + bodyBehindBarsCm) / cameraToBarsCm;
}
