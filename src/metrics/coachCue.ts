/**
 * What to fix, in one line, when the tuck slips: the movement vs the target that is largest
 * relative to how much it matters. Only movements that add frontal area are cues — a lower head
 * or narrower elbows are fine.
 */
export type CueKind = 'head-up' | 'wider' | 'left' | 'right';

export interface Cue {
  kind: CueKind;
  /** How far, m (null when not calibrated: then `px` is the only measure). */
  meters: number | null;
  px: number;
}

/** A movement counts once it passes this, m (calibrated) … */
export const CUE_LIMIT_M: Record<CueKind, number> = { 'head-up': 0.01, wider: 0.015, left: 0.015, right: 0.015 };
/** … or this, camera px (not calibrated; ~1 cm at 2 m on a 720p laptop camera). */
export const CUE_LIMIT_PX: Record<CueKind, number> = { 'head-up': 6, wider: 9, left: 9, right: 9 };

/** A head this much higher is not a slipped tuck but sitting up (m, or camera px when not calibrated). */
export const SIT_UP_M = 0.06;
export const SIT_UP_PX = 40;

export interface ShapeChange {
  upPx: number;
  sideRightPx: number | null;
  widthPx: number;
}

/** The cue to show, or null when nothing moved enough. `metersPerPixel` already includes the depth correction. */
export function coachCue(shape: ShapeChange | null, metersPerPixel: number | null): Cue | null {
  if (!shape) return null;
  const candidates: { kind: CueKind; px: number }[] = [
    { kind: 'head-up', px: shape.upPx },
    { kind: 'wider', px: shape.widthPx },
  ];
  if (shape.sideRightPx !== null) {
    candidates.push(shape.sideRightPx > 0 ? { kind: 'right', px: shape.sideRightPx } : { kind: 'left', px: -shape.sideRightPx });
  }
  let best: Cue | null = null;
  let bestRatio = 1;
  for (const { kind, px } of candidates) {
    if (px <= 0) continue;
    const meters = metersPerPixel === null ? null : px * metersPerPixel;
    const ratio = meters === null ? px / CUE_LIMIT_PX[kind] : meters / CUE_LIMIT_M[kind];
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = { kind, meters, px };
    }
  }
  return best;
}

/** "Head up 2.1 cm", "Elbows wide 1.8 cm", "Shifted 2.0 cm to your left". */
export function cueText(cue: Cue): string {
  const amount = cue.meters === null ? `${Math.round(cue.px)} px` : `${(cue.meters * 100).toFixed(1)} cm`;
  switch (cue.kind) {
    case 'head-up':
      if (cue.meters === null ? cue.px >= SIT_UP_PX : cue.meters >= SIT_UP_M) return `Sitting up (head ${amount} higher) — back into the tuck`;
      return `Head up ${amount}`;
    case 'wider':
      return `Shoulders or elbows ${amount} wider`;
    case 'left':
      return `Shifted ${amount} to your left`;
    case 'right':
      return `Shifted ${amount} to your right`;
  }
}
