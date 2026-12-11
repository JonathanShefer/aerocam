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
