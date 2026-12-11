import { coachCue, type CueKind } from './coachCue';
import { formatDuration } from './holdTracker';
import { analyzeSession, type SessionRecord, type SessionRow } from './session';

/** Words for the movement that most often took the rider out of green. */
const SLIP_WORDS: Record<CueKind, string> = {
  'head-up': 'head up',
  wider: 'elbows or shoulders wide',
  left: 'shifted left',
  right: 'shifted right',
};

/** A direction needs this many out-of-green seconds to be named: fewer is noise. */
export const MIN_SLIP_ROWS = 3;

/** The most frequent out-of-green movement in the rows (same limits as the live cue), or null. */
export function dominantSlip(rows: readonly SessionRow[], metersPerPixel: number | null): CueKind | null {
  const counts: Record<CueKind, number> = { 'head-up': 0, wider: 0, left: 0, right: 0 };
  for (const r of rows) {
    if (r.zone !== 'yellow' && r.zone !== 'red') continue;
    if (r.kind === 'basebar' || r.kind === 'climb' || r.onBreak) continue;
    if (r.upPx == null && r.widthPx == null && r.sidePx == null) continue;
    const cue = coachCue({ upPx: r.upPx ?? 0, sideRightPx: r.sidePx ?? null, widthPx: r.widthPx ?? 0 }, metersPerPixel);
    if (cue) counts[cue.kind]++;
  }
  let best: CueKind | null = null;
  let bestCount = MIN_SLIP_ROWS - 1;
  for (const kind of Object.keys(counts) as CueKind[]) {
    if (counts[kind] > bestCount) {
      best = kind;
      bestCount = counts[kind];
    }
  }
  return best;
}

/** The latest finished session before `current` with the same target name, or null. */
export function findPreviousSession(sessions: readonly SessionRecord[], current: SessionRecord): SessionRecord | null {
  if (current.targetName === null) return null;
  let best: SessionRecord | null = null;
  for (const s of sessions) {
    if (s.id === current.id || s.inProgress === true || s.targetName !== current.targetName) continue;
    if (s.startedAt >= current.startedAt) continue;
    if (!s.rows.some((r) => r.zone !== null && r.delta !== null)) continue;
    if (best === null || s.startedAt > best.startedAt) best = s;
  }
  return best;
}

/** "+6 vs last ride", "−2 vs last ride" or "same as last ride", in whole percentage points. */
function pointsText(now: number, before: number): string {
  const d = Math.round(now * 100) - Math.round(before * 100);
  if (d === 0) return 'same as last ride';
  return `${d > 0 ? '+' : '−'}${Math.abs(d)} vs last ride`;
}

/**
 * One sentence on how the tuck was held, with changes vs the previous ride when there is one:
 * "You held the tuck 78% (+6 vs last ride). First slip after 12:40 (last ride 8:10). Mostly: head up."
 * A part is left out when its data is missing. Empty string when nothing was measured.
 */
export function sessionVerdict(session: SessionRecord, previous: SessionRecord | null): string {
  const a = analyzeSession(session.rows);
  if (a.activeS === 0) return '';
  const p = previous ? analyzeSession(previous.rows) : null;
  const prev = p && p.activeS > 0 ? p : null;
  const parts: string[] = [];
  parts.push(`You held the tuck ${Math.round(a.inPosition * 100)}%${prev ? ` (${pointsText(a.inPosition, prev.inPosition)})` : ''}.`);
  if (a.firstSlipS === null) {
    parts.push(prev && prev.firstSlipS !== null ? `You never slipped (last ride ${formatDuration(prev.firstSlipS * 1000)}).` : 'You never slipped out of green.');
  } else {
    const before = prev ? (prev.firstSlipS === null ? ' (last ride: no slip)' : ` (last ride ${formatDuration(prev.firstSlipS * 1000)})`) : '';
    parts.push(`First slip after ${formatDuration(a.firstSlipS * 1000)}${before}.`);
  }
  const slip = dominantSlip(session.rows, session.metersPerPixel);
  if (slip) parts.push(`Mostly: ${SLIP_WORDS[slip]}.`);
  return parts.join(' ');
}
