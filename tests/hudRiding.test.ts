import { describe, expect, it } from 'vitest';
import { BREAK_SUB_TEXT, NEW_BEST_TEXT, ridingShapeStat, zoneBadge } from '../src/ui/hudRiding';

describe('hudRiding', () => {
  it('names each zone with a glyph and a word', () => {
    expect(zoneBadge('green')).toEqual({ glyph: '✓', word: 'On target' });
    expect(zoneBadge('yellow')).toEqual({ glyph: '!', word: 'Slipping' });
    expect(zoneBadge('red')).toEqual({ glyph: '✕', word: 'Off target' });
    expect(zoneBadge(null)).toBeNull();
  });

  it('shows only the stat the cue is about', () => {
    expect(ridingShapeStat('head-up')).toBe('head');
    expect(ridingShapeStat('wider')).toBe('width');
    expect(ridingShapeStat('left')).toBe('sideways');
    expect(ridingShapeStat('right')).toBe('sideways');
    expect(ridingShapeStat(null)).toBeNull();
  });

  it('names no keyboard key in hints', () => {
    expect(NEW_BEST_TEXT).toBe('More compact than your target for 30 s — record it after the ride');
    expect(`${NEW_BEST_TEXT} ${BREAK_SUB_TEXT}`).not.toMatch(/press|\bP\b|\bT\b/);
  });
});
