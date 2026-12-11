import { describe, expect, it } from 'vitest';
import { widgetView } from '../src/ui/widgetView';
import type { HoldSummary } from '../src/metrics/holdTracker';

const hold = (o: Partial<HoldSummary>): HoldSummary => ({
  activeMs: 0, greenMs: 0, yellowMs: 0, redMs: 0, greenShare: 0, inPositionShare: 0,
  currentGreenStreakMs: 0, bestGreenStreakMs: 0, currentInPositionRunMs: 0, bestInPositionRunMs: 0,
  outOfGreenMs: 0, paused: false, kindMs: { aero: 0, basebar: 0, climb: 0 }, ...o,
});

describe('widgetView', () => {
  it('shows "Not riding" outside a session', () => {
    expect(widgetView(false, null, null).state).toBe('idle');
  });
  it('gives in-position % and time out of counted time, plus the not-red run', () => {
    const v = widgetView(true, hold({ activeMs: 1_800_000, greenMs: 1_000_000, yellowMs: 390_000, redMs: 410_000, inPositionShare: 1_390_000 / 1_800_000, currentInPositionRunMs: 252_000, bestInPositionRunMs: 690_000 }), 'yellow');
    expect(v).toMatchObject({ state: 'yellow', percent: '77%', time: '23:10 / 30:00', run: '4:12', best: '11:30' });
  });
  it('is paused (grey) while out of view, and shows -- before anything is counted', () => {
    expect(widgetView(true, hold({ paused: true }), null)).toMatchObject({ state: 'paused', percent: '--', time: '0:00 / 0:00' });
  });
});
