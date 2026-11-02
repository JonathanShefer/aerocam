import type { SessionRecord, SessionRow } from '../metrics/session';
import { runOn, SESSIONS_STORE } from './positions';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validate a stored session; malformed ones are dropped. Rows are trusted as written by this app. */
export function parseSession(v: unknown): SessionRecord | null {
  if (!isRecord(v)) return null;
  const { id, startedAt, durationS, targetId, targetName, metersPerPixel, rows } = v;
  if (typeof id !== 'string' || typeof startedAt !== 'number' || typeof durationS !== 'number' || !Array.isArray(rows)) return null;
  return {
    id,
    startedAt,
    durationS,
    targetId: typeof targetId === 'string' ? targetId : null,
    targetName: typeof targetName === 'string' ? targetName : null,
    metersPerPixel: typeof metersPerPixel === 'number' ? metersPerPixel : null,
    rows: rows as SessionRow[],
  };
}

/** All sessions, newest first. */
export async function listSessions(): Promise<SessionRecord[]> {
  const raw = await runOn<unknown[]>(SESSIONS_STORE, 'readonly', (s) => s.getAll());
  return raw
    .map(parseSession)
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
export function downloadFile(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
