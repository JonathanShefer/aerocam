import { describe, expect, it } from 'vitest';
import { coachCue, cueText } from '../src/metrics/coachCue';

describe('coachCue', () => {
  it('is null when nothing moved enough, or only in harmless directions', () => {
    expect(coachCue(null, 0.002)).toBeNull();
    expect(coachCue({ upPx: 2, sideRightPx: 3, widthPx: 3 }, 0.002)).toBeNull(); // 4 mm, 6 mm, 6 mm
    expect(coachCue({ upPx: -20, sideRightPx: 0, widthPx: -30 }, 0.002)).toBeNull(); // lower, narrower: fine
  });

  it('picks the movement largest relative to its limit', () => {
    // Head +1.2 cm (1.2× its 1 cm limit) vs width +2.4 cm (1.6× its 1.5 cm limit): width wins.
    const cue = coachCue({ upPx: 6, sideRightPx: null, widthPx: 12 }, 0.002)!;
    expect(cue.kind).toBe('wider');
    expect(cue.meters).toBeCloseTo(0.024, 10);
    expect(cueText(cue)).toBe('Shoulders or elbows 2.4 cm wider');
  });

  it('names the side in the rider’s own left / right, and uses px when not calibrated', () => {
    expect(coachCue({ upPx: 0, sideRightPx: -10, widthPx: 0 }, 0.002)?.kind).toBe('left');
    const cue = coachCue({ upPx: 12, sideRightPx: 0, widthPx: 0 }, null)!;
    expect(cueText(cue)).toBe('Head up 12 px');
  });

  it('calls a big head lift sitting up', () => {
    expect(cueText(coachCue({ upPx: 40, sideRightPx: 0, widthPx: 0 }, 0.002)!)).toBe('Sitting up (head 8.0 cm higher) — back into the tuck');
  });
});
