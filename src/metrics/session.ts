import type { PositionKind } from './positionKind';
import type { Zone } from './zones';

/** One row per second of a session. Measurements only — never video or images. */
export interface SessionRow {
  /** Seconds since the session started. */
  t: number;
  /** Smoothed silhouette, camera px. */
  areaPx: number;
  /** Smoothed area in m² when calibrated. */
  areaM2: number | null;
  /** Change vs the target (0.03 = +3%), null without a target. */
  delta: number | null;
  /** null = paused (out of frame, recording a target, no target, break). */
  zone: Zone | null;
  /** A break taken on purpose (drinking, standing, base bar); absent in older sessions. */
  onBreak?: boolean;
  /** Recognised position (absent in older sessions: aero whenever there is a zone). */
  kind?: PositionKind | null;
  /** Movement vs the target, camera px (convert with the record's scale): head up, sideways (+ = rider's right), width. */
  upPx?: number | null;
  sidePx?: number | null;
  widthPx?: number | null;
}

export interface SessionRecord {
  id: string;
  startedAt: number;
  durationS: number;
  targetId: string | null;
  targetName: string | null;
  /** Scale used (m per camera px) at the end, for later reference. */
  metersPerPixel: number | null;
  rows: SessionRow[];
  /** Saved while still running (autosave); stays true if the app closed before Stop. */
  inProgress?: boolean;
}

export interface SessionSample {
  areaPx: number;
  metersPerPixel: number | null;
  delta: number | null;
  zone: Zone | null;
  onBreak?: boolean;
  kind?: PositionKind | null;
  shape?: { upPx: number; sideRightPx: number | null; widthPx: number } | null;
}

/** Keeps one row per second: the latest sample seen in each second. */
export class SessionRecorder {
  private startMs: number | null = null;
  private startedAt = 0;
  private rows: SessionRow[] = [];
  private lastScale: number | null = null;
  private target: { id: string | null; name: string | null } = { id: null, name: null };

  get running(): boolean {
    return this.startMs !== null;
  }

  elapsedS(nowMs: number): number {
    return this.startMs === null ? 0 : (nowMs - this.startMs) / 1000;
  }

  start(nowMs: number, wallClock: number, targetId: string | null, targetName: string | null): void {
    this.startMs = nowMs;
    this.startedAt = wallClock;
    this.rows = [];
    this.lastScale = null;
    this.target = { id: targetId, name: targetName };
  }

  add(nowMs: number, s: SessionSample): void {
    if (this.startMs === null) return;
    const t = Math.floor((nowMs - this.startMs) / 1000);
    if (t < 0) return;
    if (s.metersPerPixel !== null) this.lastScale = s.metersPerPixel;
    const row: SessionRow = {
      t,
      areaPx: Math.round(s.areaPx),
      areaM2: s.metersPerPixel !== null ? s.areaPx * s.metersPerPixel * s.metersPerPixel : null,
      delta: s.delta,
      zone: s.zone,
      onBreak: s.onBreak === true,
      kind: s.kind ?? null,
      upPx: s.shape ? Math.round(s.shape.upPx * 10) / 10 : null,
      sidePx: s.shape?.sideRightPx == null ? null : Math.round(s.shape.sideRightPx * 10) / 10,
      widthPx: s.shape ? Math.round(s.shape.widthPx * 10) / 10 : null,
    };
    const last = this.rows[this.rows.length - 1];
    if (last && last.t === t) this.rows[this.rows.length - 1] = row;
    else this.rows.push(row);
  }

  /** The session so far, for an autosave while it runs (rows copied; recording continues). */
  snapshot(nowMs: number, id: string): SessionRecord | null {
    if (this.startMs === null) return null;
    return { ...this.record(nowMs, id), rows: [...this.rows], inProgress: true };
  }

  stop(nowMs: number, id: string): SessionRecord | null {
    if (this.startMs === null) return null;
    const record = this.record(nowMs, id);
    this.startMs = null;
    this.rows = [];
    return record;
  }

  private record(nowMs: number, id: string): SessionRecord {
    return {
      id,
      startedAt: this.startedAt,
      durationS: Math.round(this.elapsedS(nowMs)),
      targetId: this.target.id,
      targetName: this.target.name,
      metersPerPixel: this.lastScale,
      rows: this.rows,
    };
  }
}

export interface SessionAnalysis {
  /** Seconds counted (not paused). */
  activeS: number;
  /** Share of active time per zone (0..1). */
  green: number;
  yellow: number;
  red: number;
  /** Not red (green + yellow): the share of time in position. */
  inPosition: number;
  /** Breaks taken on purpose: how many and how long in all (not counted anywhere else). */
  breaks: number;
  breakS: number;
  /** Seconds on the extensions, the base bar and climbing. */
  kindS: Record<PositionKind, number>;
  /** Share of the aero time in green: the perfect tuck. */
  perfectAero: number;
  /** Mean delta over active rows. */
  meanDelta: number | null;
  longestGreenS: number;
  /** Seconds from the first active second to the first non-green one; null if never left green. */
  firstSlipS: number | null;
  /** Mean seconds to get back to green after leaving it. */
  meanRecoveryS: number | null;
  /** Change of delta per 10 minutes of active riding (0.01 = +1% per 10 min): fatigue drift. */
  driftPer10Min: number | null;
  /** Mean delta in the first and the last 10 active minutes (null when shorter than 20 min). */
  first10: number | null;
  last10: number | null;
  /** Spread of minute-by-minute mean delta (standard deviation). */
  spread: number | null;
  /** 0–100: green counts full, yellow half, red nothing. */
  score: number | null;
  /** Per direction (camera px): mean offset vs the target and its drift per 10 min (≥ 5 min). */
  movement: Record<'up' | 'side' | 'width', { mean: number | null; driftPer10Min: number | null }>;
}

/** Drift is only meaningful over a real stretch of riding. */
export const MIN_DRIFT_S = 300;

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Least-squares slope of y over x. */
export function slope(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  const mx = mean(xs.slice(0, n))!;
  const my = mean(ys.slice(0, n))!;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  return den > 0 ? num / den : null;
}

/** Position of a row; older rows without one were aero whenever they had a zone. */
function kindOf(r: SessionRow): PositionKind | null {
  if (r.kind !== undefined) return r.kind;
  return r.zone !== null ? 'aero' : null;
}

/** How well the tuck was held: zones, streaks, slips, recovery and fatigue drift. */
export function analyzeSession(rows: readonly SessionRow[]): SessionAnalysis {
  const active = rows.filter((r) => r.zone !== null && r.delta !== null);
  const n = active.length;
  const count = (z: Zone) => active.filter((r) => r.zone === z).length;
  let longest = 0;
  let run = 0;
  let firstSlip: number | null = null;
  const recoveries: number[] = [];
  let outSince: number | null = null;
  active.forEach((r, i) => {
    if (r.zone === 'green') {
      run++;
      longest = Math.max(longest, run);
      if (outSince !== null) recoveries.push(i - outSince);
      outSince = null;
    } else {
      run = 0;
      if (firstSlip === null) firstSlip = i;
      if (outSince === null) outSince = i;
    }
  });
  // Active time axis (pauses removed), so a break does not look like drift.
  const xs = active.map((_, i) => i);
  const ds = active.map((r) => r.delta!);
  const perSecond = slope(xs, ds);
  const minutes: number[] = [];
  for (let i = 0; i + 60 <= n; i += 60) minutes.push(mean(ds.slice(i, i + 60))!);
  const minuteMean = mean(minutes);
  const spread = minutes.length >= 2 ? Math.sqrt(mean(minutes.map((m) => (m - minuteMean!) ** 2))!) : null;
  const long = n >= 1200;
  const direction = (pick: (r: SessionRow) => number | null | undefined) => {
    const pts = active.flatMap((r, i) => {
      const v = pick(r);
      return v === null || v === undefined ? [] : [[i, v] as const];
    });
    const s = pts.length >= MIN_DRIFT_S ? slope(pts.map((p) => p[0]), pts.map((p) => p[1])) : null;
    return { mean: mean(pts.map((p) => p[1])), driftPer10Min: s === null ? null : s * 600 };
  };
  return {
    activeS: n,
    green: n ? count('green') / n : 0,
    yellow: n ? count('yellow') / n : 0,
    red: n ? count('red') / n : 0,
    inPosition: n ? (count('green') + count('yellow')) / n : 0,
    breaks: rows.filter((r, i) => r.onBreak === true && rows[i - 1]?.onBreak !== true).length,
    breakS: rows.filter((r) => r.onBreak === true).length,
    kindS: {
      aero: rows.filter((r) => kindOf(r) === 'aero').length,
      basebar: rows.filter((r) => kindOf(r) === 'basebar').length,
      climb: rows.filter((r) => kindOf(r) === 'climb').length,
    },
    perfectAero: (() => {
      const aero = rows.filter((r) => kindOf(r) === 'aero');
      return aero.length ? aero.filter((r) => r.zone === 'green').length / aero.length : 0;
    })(),
    meanDelta: mean(ds),
    longestGreenS: longest,
    firstSlipS: firstSlip,
    meanRecoveryS: mean(recoveries),
    driftPer10Min: perSecond === null || n < MIN_DRIFT_S ? null : perSecond * 600,
    first10: long ? mean(ds.slice(0, 600)) : null,
    last10: long ? mean(ds.slice(n - 600)) : null,
    spread,
    score: n ? Math.round((100 * (count('green') + 0.5 * count('yellow'))) / n) : null,
    movement: { up: direction((r) => r.upPx), side: direction((r) => r.sidePx), width: direction((r) => r.widthPx) },
  };
}

/** CSV with a header row; empty cells for missing values. */
export function sessionToCsv(s: SessionRecord): string {
  const cell = (v: number | string | null) => (v === null ? '' : String(v));
  const lines = ['t_s,area_px,area_m2,delta_pct,zone,position,on_break,up_px,side_right_px,width_px'];
  for (const r of s.rows) {
    lines.push(
      [
        r.t,
        r.areaPx,
        r.areaM2 === null ? null : r.areaM2.toFixed(4),
        r.delta === null ? null : (r.delta * 100).toFixed(2),
        r.zone ?? 'paused',
        r.kind ?? null,
        r.onBreak ? 1 : 0,
        r.upPx ?? null,
        r.sidePx ?? null,
        r.widthPx ?? null,
      ]
        .map(cell)
        .join(','),
    );
  }
  return lines.join('\n') + '\n';
}
