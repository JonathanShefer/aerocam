import type { CueKind } from '../metrics/coachCue';
import type { Zone } from '../metrics/zones';

/** The zone said in a glyph and a word, so it reads without colour. */
export function zoneBadge(zone: Zone | null): { glyph: string; word: string } | null {
  switch (zone) {
    case 'green':
      return { glyph: '✓', word: 'On target' };
    case 'yellow':
      return { glyph: '!', word: 'Slipping' };
    case 'red':
      return { glyph: '✕', word: 'Off target' };
    case null:
      return null;
  }
}

export type ShapeStat = 'head' | 'sideways' | 'width';

/** While riding, only the direction stat the current cue is about is shown. */
export function ridingShapeStat(cue: CueKind | null): ShapeStat | null {
  switch (cue) {
    case 'head-up':
      return 'head';
    case 'wider':
      return 'width';
    case 'left':
    case 'right':
      return 'sideways';
    case null:
      return null;
  }
}

/** Hint for a position more compact than the target; no key is named (touch, and no hands free while riding). */
export const NEW_BEST_TEXT = 'More compact than your target for 30 s — record it after the ride';
export const BREAK_SUB_TEXT = 'Back in green for 2 s ends it';

/**
 * Deviation bar under Position % (TrainerRoad's target bar): the zone limits are bands, never
 * printed digits. The bar runs from `-yellow` (more compact) to `red × 1.5`; everything is a
 * share of its width, clamped to the ends.
 */
export interface DeviationLayout {
  /** Where 0 % (the target) sits. */
  zero: number;
  /** End of the green band (the yellow limit). */
  yellowAt: number;
  /** End of the yellow band (the red limit). */
  redAt: number;
  /** The live value, or null when nothing is measured. */
  live: number | null;
  /** The ride average, or null. */
  average: number | null;
}

export function deviationLayout(
  delta: number | null,
  average: number | null,
  limits: { yellowAbove: number; redAbove: number },
): DeviationLayout {
  const lo = -limits.yellowAbove;
  const hi = Math.max(limits.redAbove * 1.5, limits.yellowAbove * 2);
  const at = (d: number) => Math.min(1, Math.max(0, (d - lo) / (hi - lo)));
  return {
    zero: at(0),
    yellowAt: at(limits.yellowAbove),
    redAt: at(limits.redAbove),
    live: delta === null ? null : at(delta),
    average: average === null ? null : at(average),
  };
}

/** Running mean of the measured delta over the ride, for the white dot on the deviation bar. */
export class RideAverage {
  private sum = 0;
  private n = 0;

  add(delta: number | null): void {
    if (delta === null || !Number.isFinite(delta)) return;
    this.sum += delta;
    this.n++;
  }

  reset(): void {
    this.sum = 0;
    this.n = 0;
  }

  get value(): number | null {
    return this.n === 0 ? null : this.sum / this.n;
  }
}

/** The 5-minute strip while riding: share of the bar filled so far (fills from the left, then scrolls). */
export function stripFill(cellCount: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.min(1, Math.max(0, cellCount / capacity));
}
