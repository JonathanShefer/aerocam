import { POSITION_KINDS, type PositionKind } from '../metrics/positionKind';
import type { SessionRecord, SessionRow } from '../metrics/session';
import type { Zone } from '../metrics/zones';
import { runOn, SESSIONS_STORE } from './positions';
import { finite, isRecord } from './validate';


const finiteOrNull = (v: unknown): number | null => (finite(v) ? v : null);
const ZONES: readonly unknown[] = ['green', 'yellow', 'red'];

/** One row; malformed rows are dropped (they may come from a backup file, not only from this app). */
export function parseSessionRow(v: unknown): SessionRow | null {
  if (!isRecord(v)) return null;
  const { t, areaPx, areaM2, delta, zone, onBreak, kind, upPx, sidePx, widthPx } = v;
  if (!finite(t) || !Number.isInteger(t) || t < 0 || !finite(areaPx) || areaPx < 0) return null;
  if (zone !== null && !ZONES.includes(zone)) return null;
  return {
    t,
    areaPx,
    areaM2: finite(areaM2) && areaM2 >= 0 ? areaM2 : null,
    delta: finiteOrNull(delta),
    zone: zone as Zone | null,
    onBreak: onBreak === true,
    kind: (POSITION_KINDS as readonly unknown[]).includes(kind) ? (kind as PositionKind) : kind === undefined ? undefined : null,
    upPx: finiteOrNull(upPx),
    sidePx: finiteOrNull(sidePx),
    widthPx: finiteOrNull(widthPx),
  };
}

/** Rows per session are capped (one per second: 24 h) so a bad file cannot fill the memory. */
export const MAX_SESSION_ROWS = 86_400;

/** Validate a stored session; malformed ones are dropped. `maxRows` caps untrusted input (backup files). */
export function parseSession(v: unknown, maxRows = Infinity): SessionRecord | null {
  if (!isRecord(v)) return null;
  const { id, startedAt, durationS, targetId, targetName, metersPerPixel, rows, inProgress } = v;
  if (typeof id !== 'string' || id === '' || id.length > 100 || !finite(startedAt) || !finite(durationS) || durationS < 0 || !Array.isArray(rows)) {
    return null;
  }
  if (rows.length > maxRows) return null;
  return {
    id,
    startedAt,
    durationS,
    targetId: typeof targetId === 'string' ? targetId : null,
    targetName: typeof targetName === 'string' ? targetName.slice(0, 200) : null,
    metersPerPixel: finite(metersPerPixel) && metersPerPixel > 0 ? metersPerPixel : null,
    rows: rows.map(parseSessionRow).filter((r): r is SessionRow => r !== null),
    ...(inProgress === true ? { inProgress: true } : {}),
  };
}

/** All sessions, newest first. */
export async function listSessions(): Promise<SessionRecord[]> {
  return parseStoredSessions(await runOn<unknown[]>(SESSIONS_STORE, 'readonly', (s) => s.getAll()));
}

/** Newest first. Called one by one: `.map(parseSession)` would pass the array index as `maxRows`. */
export function parseStoredSessions(raw: readonly unknown[]): SessionRecord[] {
  return raw
    .map((v) => parseSession(v))
    .filter((s): s is SessionRecord => s !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
}

export async function saveSession(s: SessionRecord): Promise<void> {
  await runOn(SESSIONS_STORE, 'readwrite', (st) => st.put(s));
}

export async function deleteSession(id: string): Promise<void> {
  await runOn(SESSIONS_STORE, 'readwrite', (st) => st.delete(id));
}

/** Offer a file to save (local app: a plain download link). */
export function downloadFile(filename: string, content: string | Blob, type: string): void {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
