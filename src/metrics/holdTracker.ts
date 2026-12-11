import type { PositionKind } from './positionKind';
import type { Zone } from './zones';

/** One strip cell per this interval. */
export const STRIP_STEP_MS = 1000;
/** Strip length: the last 5 minutes. */
export const STRIP_MS = 5 * 60_000;
/** A longer gap between updates (tab hidden, frame drop) counts as at most this. */
export const MAX_STEP_MS = 250;
/** Out of frame this long or less keeps a green streak (mask dropout); longer ends it. */
export const STREAK_GAP_MS = 3000;

/** A zone while in aero; base bar / climbing when recognised; null = paused (no target, out of frame, break). */
export type StripCell = Zone | 'basebar' | 'climb' | null;

type CellMs = Record<'green' | 'yellow' | 'red' | 'basebar' | 'climb', number>;
const emptyCell = (): CellMs => ({ green: 0, yellow: 0, red: 0, basebar: 0, climb: 0 });

export interface HoldSummary {
  /** Time counted (not paused), ms. */
  activeMs: number;
  greenMs: number;
  yellowMs: number;
  redMs: number;
  /** greenMs / activeMs (0 when nothing counted). */
  greenShare: number;
  /** Not red: (greenMs + yellowMs) / activeMs — the share of time in position (0 when nothing counted). */
  inPositionShare: number;
  currentGreenStreakMs: number;
  bestGreenStreakMs: number;
  /** Time in position (green or yellow) without red, now and best; same gap rules as the green streak. */
  currentInPositionRunMs: number;
  bestInPositionRunMs: number;
  /** How long the position has been out of green right now (0 while green or paused). */
  outOfGreenMs: number;
  paused: boolean;
  /** Time on the extensions, on the base bar and climbing (breaks and out of frame not counted). */
  kindMs: Record<PositionKind, number>;
}

/**
 * How well the tuck is held: time per zone, green streaks, and a per-second strip of the last
 * 5 minutes. Pausing stops the clocks; the green streak survives only a short dropout
 * (≤ `STREAK_GAP_MS`) and ends on a break, the base bar or climbing.
 */
export class HoldTracker {
  private lastT: number | null = null;
  private zoneMs = { green: 0, yellow: 0, red: 0 };
  private kindMs: Record<PositionKind, number> = { aero: 0, basebar: 0, climb: 0 };
  private streakMs = 0;
  private bestStreakMs = 0;
  private runMs = 0;
  private bestRunMs = 0;
  private outMs = 0;
  /** How long the rider has been out of frame (no zone, no position, no break). */
  private gapMs = 0;
  private paused = true;
  private strip: StripCell[] = [];
  private stripStart: number | null = null;
  /** Time spent per zone / position in the strip cell being filled. */
  private cellMs = emptyCell();

  reset(): void {
    this.lastT = null;
    this.zoneMs = { green: 0, yellow: 0, red: 0 };
    this.kindMs = { aero: 0, basebar: 0, climb: 0 };
    this.streakMs = 0;
    this.bestStreakMs = 0;
    this.runMs = 0;
    this.bestRunMs = 0;
    this.outMs = 0;
    this.gapMs = 0;
    this.paused = true;
    this.strip = [];
    this.stripStart = null;
    this.cellMs = emptyCell();
  }

  /**
   * Call once per processed frame with the current zone (null when not judged) and position
   * (null when paused; defaults to aero whenever there is a zone); `onBreak` for a break taken on purpose.
   */
  add(t: number, zone: Zone | null, kind: PositionKind | null = zone === null ? null : 'aero', onBreak = false): void {
    const dt = this.lastT === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, t - this.lastT));
    this.lastT = t;
    this.paused = zone === null;
    if (kind !== null && dt > 0) {
      this.kindMs[kind] += dt;
      if (kind !== 'aero') this.cellMs[kind] += dt;
    }
    if (zone !== null && dt > 0) {
      this.zoneMs[zone] += dt;
      if (kind === 'aero' || kind === null) this.cellMs[zone] += dt;
      if (zone === 'red') this.runMs = 0;
      else {
        this.runMs += dt;
        this.bestRunMs = Math.max(this.bestRunMs, this.runMs);
      }
      if (zone === 'green') {
        this.streakMs += dt;
        this.bestStreakMs = Math.max(this.bestStreakMs, this.streakMs);
        this.outMs = 0;
      } else {
        this.streakMs = 0;
        this.outMs += dt;
      }
    } else if (zone === null) {
      this.outMs = 0;
    }
    // A streak is time held in the tuck: a break or another position ends it, and so does a pause
    // longer than a mask dropout.
    this.gapMs = zone === null && kind === null && !onBreak ? this.gapMs + dt : 0;
    if (onBreak || (kind !== null && kind !== 'aero') || this.gapMs > STREAK_GAP_MS) {
      this.streakMs = 0;
      this.runMs = 0;
    }
    this.advanceStrip(t);
  }

  summary(): HoldSummary {
    const { green, yellow, red } = this.zoneMs;
    const activeMs = green + yellow + red;
    return {
      activeMs,
      greenMs: green,
      yellowMs: yellow,
      redMs: red,
      greenShare: activeMs > 0 ? green / activeMs : 0,
      inPositionShare: activeMs > 0 ? (green + yellow) / activeMs : 0,
      currentGreenStreakMs: this.streakMs,
      bestGreenStreakMs: this.bestStreakMs,
      currentInPositionRunMs: this.runMs,
      bestInPositionRunMs: this.bestRunMs,
      outOfGreenMs: this.outMs,
      paused: this.paused,
      kindMs: { ...this.kindMs },
    };
  }

  /** Finished strip cells, oldest first (at most 5 minutes). */
  stripCells(): readonly StripCell[] {
    return this.strip;
  }

  private advanceStrip(t: number): void {
    if (this.stripStart === null) {
      this.stripStart = t;
      return;
    }
    while (t - this.stripStart >= STRIP_STEP_MS) {
      this.strip.push(dominantZone(this.cellMs));
      this.cellMs = emptyCell();
      this.stripStart += STRIP_STEP_MS;
    }
    const max = STRIP_MS / STRIP_STEP_MS;
    if (this.strip.length > max) this.strip.splice(0, this.strip.length - max);
  }
}

/** What filled a cell most; null when the whole cell was paused. Ties go to the worse zone. */
export function dominantZone(ms: { green: number; yellow: number; red: number; basebar?: number; climb?: number }): StripCell {
  // Tie order: worst first.
  const order = [
    ['red', ms.red],
    ['yellow', ms.yellow],
    ['basebar', ms.basebar ?? 0],
    ['climb', ms.climb ?? 0],
    ['green', ms.green],
  ] as const;
  let best: StripCell = null;
  let bestMs = 0;
  for (const [cell, v] of order) {
    if (v > bestMs) {
      best = cell;
      bestMs = v;
    }
  }
  return best;
}

/** A cue is due after `afterMs` out of green, then again every `afterMs` while still out. */
export function cueDue(outOfGreenMs: number, msSinceLastCue: number, afterMs: number): boolean {
  return outOfGreenMs >= afterMs && msSinceLastCue >= afterMs;
}

/** mm:ss (or h:mm:ss) for clocks and streaks. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
