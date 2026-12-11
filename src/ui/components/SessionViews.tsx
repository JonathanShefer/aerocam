import { memo, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { formatDuration } from '../../metrics/holdTracker';
import { signedPercent } from '../../metrics/percent';
import { analyzeSession, sessionToCsv, STOP_TRIM_S, timeBreakdown, type SessionRecord, type TimeUse } from '../../metrics/session';
import { sessionVerdict } from '../../metrics/sessionVerdict';
import { downloadFile } from '../../storage/sessions';
import { CELL_CSS } from '../zoneColor';

const pct = (x: number | null, digits = 0) => (x === null ? '–' : `${(x * 100).toFixed(digits)}%`);

/** "12:00 · 2:30 · 0:40": time on the extensions, the base bar and climbing. */
const signedPct = (x: number | null) => (x === null ? '–' : signedPercent(x));
const dateLabel = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "1.2 cm higher · +0.4 cm / 10 min" from camera px and the session's scale. */
function move(m: { mean: number | null; driftPer10Min: number | null }, mpp: number | null, plus: string, minus: string): string {
  if (m.mean === null) return '–';
  const len = (px: number) => (mpp === null ? `${Math.abs(px).toFixed(0)} px` : `${(Math.abs(px) * mpp * 100).toFixed(1)} cm`);
  const where = Math.abs(m.mean) < 0.5 ? 'on target' : `${len(m.mean)} ${m.mean > 0 ? plus : minus}`;
  const drift = m.driftPer10Min === null ? '' : ` · ${m.driftPer10Min >= 0 ? '+' : '−'}${len(m.driftPer10Min)}`;
  return where + drift;
}

interface SectionProps {
  running: boolean;
  elapsedS: number;
  hasTarget: boolean;
  sessionCount: number;
  onStart: () => void;
  onStop: () => void;
  onHistory: () => void;
}

/** Main panel: start / stop a session, open the history. */
export function SessionSection({ running, elapsedS, hasTarget, sessionCount, onStart, onStop, onHistory }: SectionProps) {
  return (
    <section className="mp-section">
      <h3 className="panel-title">Session</h3>
      {running ? (
        <div className="seg-row">
          <span className="session-clock">
            <span className="rec-dot" aria-hidden /> {formatDuration(elapsedS * 1000)}
          </span>
          <button className="btn btn-primary" onClick={onStop}>
            Stop and analyse
          </button>
        </div>
      ) : null}
      {running ? (
        <p className="hint">Hands are ignored while you ride. The last {STOP_TRIM_S} s before Stop (getting off the bike) are left out.</p>
      ) : (
        <>
          <button className="btn btn-primary btn-block" onClick={onStart} disabled={!hasTarget}>
            Start session
          </button>
          {!hasTarget && <p className="hint">Record or pick a target first: a session measures how well you hold it.</p>}
        </>
      )}
      {sessionCount > 0 && (
        <button className="btn-link" onClick={onHistory}>
          History ({sessionCount})
        </button>
      )}
    </section>
  );
}

/** Delta over time with the zone of each second as a colored band underneath. */
function DeltaChart({ session }: { session: SessionRecord }) {
  const w = 640;
  const h = 160;
  const rows = session.rows;
  const end = Math.max(1, rows[rows.length - 1]?.t ?? 1);
  const deltas = rows.flatMap((r) => (r.delta === null || r.zone === null ? [] : [r.delta]));
  const hi = Math.max(0.08, ...deltas);
  const lo = Math.min(-0.04, ...deltas);
  const x = (t: number) => (t / end) * w;
  const y = (d: number) => 8 + ((hi - d) / (hi - lo)) * (h - 40);
  let path = '';
  let open = false;
  for (const r of rows) {
    if (r.delta === null || r.zone === null) {
      open = false;
      continue;
    }
    path += `${open ? 'L' : 'M'}${x(r.t).toFixed(1)} ${y(r.delta).toFixed(1)}`;
    open = true;
  }
  return (
    <svg className="session-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Change vs target over the session">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} className="chart-zero" />
      <text x="4" y={y(0) - 4} className="chart-label">
        target
      </text>
      <path d={path} className="chart-line" />
      {rows.map((r) => (
        <rect
          key={r.t}
          x={x(r.t)}
          y={h - 22}
          width={Math.max(1, w / end)}
          height="14"
          fill={r.kind === 'basebar' || r.kind === 'climb' ? CELL_CSS[r.kind] : r.zone ? CELL_CSS[r.zone] : 'var(--hair)'}
        />
      ))}
      <text x="4" y={h - 26} className="chart-label">
        0:00
      </text>
      <text x={w - 4} y={h - 26} textAnchor="end" className="chart-label">
        {formatDuration(end * 1000)}
      </text>
    </svg>
  );
}

const TIME_USE: { use: Exclude<TimeUse, 'aero'>; label: string; color: string }[] = [
  { use: 'basebar', label: 'Base bar', color: CELL_CSS.basebar },
  { use: 'climb', label: 'Climbing', color: CELL_CSS.climb },
  { use: 'out', label: 'Out of the tuck (moving, sitting up)', color: CELL_CSS.red },
  { use: 'break', label: 'Breaks', color: 'var(--muted)' },
  { use: 'away', label: 'Off the bike / out of view', color: 'var(--hair)' },
  { use: 'other', label: 'Other', color: 'var(--panel-edge)' },
];

/** How long the session was and where every second went (under Details). */
function TimeUseView({ session }: { session: SessionRecord }) {
  const b = timeBreakdown(session);
  const share = (sec: number) => (b.totalS > 0 ? sec / b.totalS : 0);
  const rest = TIME_USE.filter((t) => b.s[t.use] > 0);
  return (
    <section className="time-use">
      <div className="time-use-head">
        <div>
          <span className="stat-label">Session</span>
          <span className="time-use-big">{formatDuration(b.totalS * 1000)}</span>
        </div>
      </div>
      <div className="time-use-bar" role="img" aria-label="Where the session time went">
        <span style={{ flexGrow: b.s.aero, background: CELL_CSS.green }} />
        {rest.map((t) => (
          <span key={t.use} style={{ flexGrow: b.s[t.use], background: t.color }} />
        ))}
      </div>
      {rest.length > 0 && (
        <ul className="time-use-list">
          {rest.map((t) => (
            <li key={t.use}>
              <span className="time-use-dot" style={{ background: t.color }} aria-hidden />
              <span className="time-use-label">{t.label}</span>
              <span className="time-use-value">
                {formatDuration(b.s[t.use] * 1000)} · {pct(share(b.s[t.use]))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** After a session: a verdict first, then In position and Perfect aero; everything else under Details. */
export const SessionSummary = memo(function SessionSummary({
  session,
  previous,
  best = null,
  onClose,
}: {
  session: SessionRecord;
  previous: SessionRecord | null;
  /** Highest In position share of the other sessions, or null when there are none. */
  best?: number | null;
  onClose: () => void;
}) {
  const a = useMemo(() => analyzeSession(session.rows), [session]);
  const previousA = useMemo(() => (previous ? analyzeSession(previous.rows) : null), [previous]);
  // Intervals.icu: a few headline figures by importance; a figure with no data is left out.
  const figures: [string, string, string?][] = [
    ['Perfect aero', a.kindS.aero ? pct(a.perfectAero) : '', 'Share of your time on the extensions that was green'],
    ['Time in aero', a.kindS.aero ? formatDuration(a.kindS.aero * 1000) : ''],
    ['Longest green streak', a.activeS ? formatDuration(a.longestGreenS * 1000) : ''],
    ['First slip after', a.activeS ? (a.firstSlipS === null ? 'never' : formatDuration(a.firstSlipS * 1000)) : ''],
    ['Fatigue drift', a.driftPer10Min === null ? '' : `${signedPct(a.driftPer10Min)} / 10 min`],
  ];
  const headline = figures.filter((f) => f[1] !== '');
  const verdict = useMemo(() => sessionVerdict(session, previous), [session, previous]);
  const name = `aerocam-${new Date(session.startedAt).toISOString().slice(0, 16).replace(':', '')}`;
  const stats: [string, string, string?][] = [
    ['Green / yellow / red', `${pct(a.green)} / ${pct(a.yellow)} / ${pct(a.red)}`],
    ['Breaks (not counted)', a.breaks === 0 ? 'none' : `${a.breaks} · ${formatDuration(a.breakS * 1000)}`],
    ['Score', a.score === null ? '–' : `${a.score}/100`, 'Green seconds count in full, yellow seconds count half, red nothing.'],
    ['Back to green in', a.meanRecoveryS === null ? '–' : `${a.meanRecoveryS.toFixed(0)} s on average`],
    ['Mean vs target', signedPct(a.meanDelta)],
    ['Fatigue drift', a.driftPer10Min === null ? 'needs 5 min' : `${signedPct(a.driftPer10Min)} per 10 min`],
    ['First 10 / last 10 min', a.first10 === null ? 'needs 20 min' : `${signedPct(a.first10)} / ${signedPct(a.last10)}`],
    ['Minute-to-minute spread', a.spread === null ? '–' : `±${(a.spread * 100).toFixed(1)}%`],
    ['Head (mean · drift / 10 min)', move(a.movement.up, session.metersPerPixel, 'higher', 'lower')],
    ['Sideways (mean · drift / 10 min)', move(a.movement.side, session.metersPerPixel, 'to your right', 'to your left')],
    ['Width (mean · drift / 10 min)', move(a.movement.width, session.metersPerPixel, 'wider', 'narrower')],
  ];
  return (
    <div className="compare-backdrop" role="dialog" aria-label="Session summary">
      <div className="compare panel">
        <header className="drawer-head">
          <h2>Session · {dateLabel(session.startedAt)}</h2>
          <button className="btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>
        {verdict && <p className="session-verdict">{verdict}</p>}
        <div className="summary-hero">
          <span className="stat-label">In position</span>
          <span className="summary-hero-value">
            {pct(a.inPosition)} <span className="time-use-pct">{formatDuration(a.inPosition * a.activeS * 1000)}</span>
          </span>
          {(best !== null || previousA) && (
            <span className="summary-ref">
              {best !== null && <>Best {pct(best)}</>}
              {best !== null && previousA && ' · '}
              {previousA && <>Last {pct(previousA.inPosition)}</>}
            </span>
          )}
          {best !== null && a.activeS > 0 && a.inPosition > best && <span className="summary-chip">Best ride yet</span>}
        </div>
        <dl className="summary-grid">
          {headline.map(([k, v, hint]) => (
            <div key={k} className="summary-fig" title={hint}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">
          Target: {session.targetName ?? 'none'} · in position = green or yellow, not red
        </p>
        <details className="session-details">
          <summary className="advanced-summary panel-title">Details</summary>
          <TimeUseView session={session} />
          <DeltaChart session={session} />
          <dl className="stat-list session-stats">
            {stats.map(([k, v, hint]) => (
              <div key={k} className="session-stat" title={hint}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </details>
        <div className="seg-row">
          <button className="btn" onClick={() => downloadFile(`${name}.csv`, sessionToCsv(session), 'text/csv')}>
            Export CSV
          </button>
          <button className="btn" onClick={() => downloadFile(`${name}.json`, JSON.stringify(session, null, 1), 'application/json')}>
            Export JSON
          </button>
        </div>
      </div>
    </div>
  );
});

interface HistoryProps {
  sessions: readonly SessionRecord[];
  onOpen: (s: SessionRecord) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

/** All sessions, newest first, with the trend of time in green. */
export function SessionHistory({ sessions, onOpen, onDelete, onClose }: HistoryProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Every row of every session: not on each render (one click on delete re-renders this list).
  const analysed = useMemo(() => sessions.map((s) => ({ s, a: analyzeSession(s.rows) })), [sessions]);
  const trend = [...analysed].reverse();
  const tw = 640;
  const th = 80;
  const line = (share: (a: (typeof trend)[number]['a']) => number) =>
    trend.map(({ a }, i) => `${trend.length > 1 ? (i / (trend.length - 1)) * tw : tw / 2},${th - 8 - share(a) * (th - 16)}`).join(' ');
  return (
    <div className="compare-backdrop" role="dialog" aria-label="Session history">
      <div className="compare panel">
        <header className="drawer-head">
          <h2>Session history</h2>
          <button className="btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>
        {trend.length > 1 && (
          <svg className="session-chart" viewBox={`0 0 ${tw} ${th}`} role="img" aria-label="In position and in green per session, oldest to newest">
            <polyline points={line((a) => a.inPosition)} className="chart-line" />
            <polyline points={line((a) => a.green)} className="chart-line chart-line-green" />
          </svg>
        )}
        {trend.length > 1 && (
          <p className="chart-legend">
            <span className="legend-item">
              <span className="legend-swatch" aria-hidden />
              In position
            </span>
            <span className="legend-item">
              <span className="legend-swatch legend-swatch-green" aria-hidden />
              In green
            </span>
            <span className="legend-note">oldest → newest</span>
          </p>
        )}
        <table className="compare-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Target</th>
              <th>Length</th>
              <th>In position</th>
              <th>In green</th>
              <th>Drift / 10 min</th>
              <th>Score</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {analysed.map(({ s, a }) => (
              <tr key={s.id}>
                <td>
                  <button className="btn-link" onClick={() => onOpen(s)}>
                    {dateLabel(s.startedAt)}
                  </button>
                  {s.inProgress && (
                    <span className="badge tone-warn" title="The app closed before Stop: saved up to the last autosave">
                      {' '}
                      not stopped
                    </span>
                  )}
                </td>
                <td dir="auto">{s.targetName ?? '–'}</td>
                <td className="num">{formatDuration(s.durationS * 1000)}</td>
                <td className="num">{pct(a.inPosition)}</td>
                <td className="num">{pct(a.green)}</td>
                <td className="num">{signedPct(a.driftPer10Min)}</td>
                <td className="num">{a.score ?? '–'}</td>
                <td>
                  {confirmId === s.id ? (
                    <span className="seg-row">
                      <button className="btn btn-danger" onClick={() => onDelete(s.id)}>
                        Delete
                      </button>
                      <button className="btn" onClick={() => setConfirmId(null)}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button className="btn btn-icon" onClick={() => setConfirmId(s.id)} aria-label="Delete session">
                      <Icon name="close" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
