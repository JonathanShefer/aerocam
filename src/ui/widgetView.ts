import { formatDuration, type HoldSummary } from '../metrics/holdTracker';
import type { Zone } from '../metrics/zones';

/** What the floating widget shows: in-position %, time in position out of counted time, the not-red run. */
export interface WidgetView {
  state: 'idle' | 'paused' | Zone;
  percent: string;
  time: string;
  run: string;
  best: string;
}

export function widgetView(sessionRunning: boolean, hold: HoldSummary | null, zone: Zone | null): WidgetView {
  if (!sessionRunning || hold === null) return { state: 'idle', percent: '--', time: 'Not riding', run: '', best: '' };
  const inPositionMs = hold.greenMs + hold.yellowMs;
  return {
    state: zone === null || hold.paused ? 'paused' : zone,
    percent: hold.activeMs > 0 ? `${Math.round(hold.inPositionShare * 100)}%` : '--',
    time: `${formatDuration(inPositionMs)} / ${formatDuration(hold.activeMs)}`,
    run: formatDuration(hold.currentInPositionRunMs),
    best: formatDuration(hold.bestInPositionRunMs),
  };
}
