import { sourceTable, type Alignment } from '../vision/alignment';
import type { Mask } from '../vision/maskOps';

/** Where the hands are: on the extensions (aero), on the base bar, or climbing (sitting up or standing). */
export type PositionKind = 'aero' | 'basebar' | 'climb';
export const POSITION_KINDS: readonly PositionKind[] = ['aero', 'basebar', 'climb'];
export const KIND_LABELS: Record<PositionKind, string> = { aero: 'Aero', basebar: 'Base bar', climb: 'Climbing' };

/**
 * A saved base bar / climbing position must match at least this well (IoU) to be recognised (default;
 * tunable). Demo rider: the same pose matches 96–100 %, sitting up on the pads matches the base bar 78 %.
 */
export const MIN_KIND_MATCH = 0.85;
/** ...and beat the aero target by this much, so a slip in aero is never mistaken for a break. */
export const KIND_MARGIN = 0.03;
/**
 * A new position must win this long before the label switches. With the score window below, a change
 * shows after about 2.5 s (the old position's peak lingers one window).
 */
export const KIND_SWITCH_MS = 1000;
/** Each score is the best match over this window: about a pedal stroke, so rocking out of the saddle still matches. */
export const KIND_SCORE_WINDOW_MS = 1500;

/**
 * Overlap of the live silhouette with a reference silhouette mapped by `align`, as intersection
 * over union, counted on live rows [0, maxRow) only (the upper body; legs move every stroke).
 * Both masks are at the same processing resolution. 0 when both are empty.
 */
export function overlapScore(live: Mask, ref: Mask, width: number, height: number, align: Alignment, maxRow = height): number {
  const cols = sourceTable(align.scale, align.dx, width);
  const srcRows = sourceTable(align.scale, align.dy, height);
  const rows = Math.max(0, Math.min(height, Math.round(maxRow)));
  let inter = 0;
  let union = 0;
  for (let y = 0; y < rows; y++) {
    const ry = srcRows[y]!;
    const refRow = ry >= 0 ? ry * width : -1;
    const liveRow = y * width;
    for (let x = 0; x < width; x++) {
      const a = live[liveRow + x]! > 0;
      const rx = cols[x]!;
      const b = refRow >= 0 && rx >= 0 && ref[refRow + rx]! > 0;
      if (a && b) inter++;
      if (a || b) union++;
    }
  }
  return union > 0 ? inter / union : 0;
}

export type KindScores = Partial<Record<PositionKind, number>>;

/**
 * The position this frame from the best overlap per kind. Aero is the default: another kind wins only
 * when it matches well on its own and clearly better than the aero target.
 */
export function pickKind(scores: KindScores, minMatch = MIN_KIND_MATCH): PositionKind {
  const aero = scores.aero ?? 0;
  let best: PositionKind = 'aero';
  let bestScore = -1;
  for (const kind of ['basebar', 'climb'] as const) {
    const s = scores[kind];
    if (s === undefined || s < minMatch || s < aero + KIND_MARGIN) continue;
    if (s > bestScore) {
      best = kind;
      bestScore = s;
    }
  }
  return best;
}

/** Largest value over a sliding time window. */
export class RollingMax {
  private readonly samples: { t: number; v: number }[] = [];

  constructor(private readonly windowMs = KIND_SCORE_WINDOW_MS) {}

  reset(): void {
    this.samples.length = 0;
  }

  add(t: number, v: number): number {
    this.samples.push({ t, v });
    while (this.samples.length > 0 && t - this.samples[0]!.t > this.windowMs) this.samples.shift();
    let max = -Infinity;
    for (const s of this.samples) max = Math.max(max, s.v);
    return max;
  }
}

/** Steady label: a new kind takes over only after winning for KIND_SWITCH_MS in a row. */
export class KindTracker {
  private current: PositionKind = 'aero';
  private candidate: PositionKind | null = null;
  private since = 0;

  constructor(private readonly switchMs = KIND_SWITCH_MS) {}

  reset(): void {
    this.current = 'aero';
    this.candidate = null;
  }

  get kind(): PositionKind {
    return this.current;
  }

  update(t: number, instant: PositionKind): PositionKind {
    if (instant === this.current) {
      this.candidate = null;
    } else if (instant !== this.candidate) {
      this.candidate = instant;
      this.since = t;
    } else if (t - this.since >= this.switchMs) {
      this.current = instant;
      this.candidate = null;
    }
    return this.current;
  }
}
