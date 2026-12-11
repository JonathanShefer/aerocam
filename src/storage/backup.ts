import type { SessionRecord } from '../metrics/session';
import { parseSettings, type Settings } from '../settings/settings';
import { listPositions, parsePosition, savePosition, type SavedPosition } from './positions';
import { listSessions, MAX_SESSION_ROWS, parseSession, saveSession } from './sessions';
import { isRecord } from './validate';

/**
 * One file with everything AeroCam keeps in this browser: saved positions (with their masks and
 * snapshots), session history and settings. Measurements and silhouettes only — the snapshots are
 * the single camera frame saved with each position, and the file stays on this computer.
 */
export const BACKUP_FORMAT = 'aerocam-backup';
export const BACKUP_VERSION = 1;
/** Larger files are refused before parsing (a real backup is a few MB). */
export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const MAX_POSITIONS = 500;
const MAX_SESSIONS = 5000;

export interface BackupContents {
  positions: SavedPosition[];
  sessions: SessionRecord[];
  settings: Settings | null;
  /** Records in the file that failed validation and were left out. */
  skipped: number;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  // Chunks keep String.fromCharCode's argument list short.
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function base64ToBytes(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return null;
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** 0/1 mask → 1 bit per pixel (8× smaller), most significant bit first. */
export function packMask(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(mask.length / 8));
  for (let i = 0; i < mask.length; i++) if (mask[i]) out[i >> 3]! |= 0x80 >> (i & 7);
  return out;
}

export function unpackMask(bits: Uint8Array, length: number): Uint8Array | null {
  if (bits.length !== Math.ceil(length / 8)) return null;
  const mask = new Uint8Array(length);
  for (let i = 0; i < length; i++) mask[i] = bits[i >> 3]! & (0x80 >> (i & 7)) ? 1 : 0;
  return mask;
}


async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

export async function buildBackup(positions: readonly SavedPosition[], sessions: readonly SessionRecord[], settings: Settings, now = Date.now()): Promise<string> {
  const packed = await Promise.all(
    positions.map(async (p) => ({
      ...p,
      mask: bytesToBase64(packMask(p.mask)),
      snapshot: p.snapshot ? { type: p.snapshot.type, data: await blobToBase64(p.snapshot) } : null,
    })),
  );
  return JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now, positions: packed, sessions, settings });
}

/** Validate a backup file. Everything in it is untrusted: each record goes through the same parsers as storage. */
export function parseBackup(text: string): BackupContents | { error: string } {
  if (text.length > MAX_BACKUP_BYTES) return { error: 'The file is too big to be an AeroCam backup.' };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { error: 'This is not an AeroCam backup (not JSON).' };
  }
  if (!isRecord(doc) || doc['format'] !== BACKUP_FORMAT) return { error: 'This is not an AeroCam backup.' };
  if (doc['version'] !== BACKUP_VERSION) return { error: 'This backup was made by a newer AeroCam.' };
  const rawPositions = Array.isArray(doc['positions']) ? doc['positions'].slice(0, MAX_POSITIONS) : [];
  const rawSessions = Array.isArray(doc['sessions']) ? doc['sessions'].slice(0, MAX_SESSIONS) : [];
  let skipped = 0;
  const positions: SavedPosition[] = [];
  for (const raw of rawPositions) {
    const p = isRecord(raw) ? parsePosition(unpackRecord(raw)) : null;
    if (p) positions.push(p);
    else skipped++;
  }
  const sessions: SessionRecord[] = [];
  for (const raw of rawSessions) {
    const s = parseSession(raw, MAX_SESSION_ROWS);
    if (s) sessions.push(s);
    else skipped++;
  }
  const settings = isRecord(doc['settings']) ? parseSettings(JSON.stringify(doc['settings'])) : null;
  return { positions, sessions, settings, skipped };
}

/** Mask and snapshot back to binary; anything that does not decode becomes invalid and is rejected by parsePosition. */
function unpackRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const { maskWidth, maskHeight, mask, snapshot } = raw;
  let unpacked: Uint8Array | null = null;
  if (typeof mask === 'string' && typeof maskWidth === 'number' && typeof maskHeight === 'number' && maskWidth * maskHeight <= 4096 * 4096) {
    const bits = base64ToBytes(mask);
    unpacked = bits ? unpackMask(bits, maskWidth * maskHeight) : null;
  }
  let blob: Blob | null = null;
  if (isRecord(snapshot) && typeof snapshot['data'] === 'string' && (snapshot['type'] === 'image/jpeg' || snapshot['type'] === 'image/png')) {
    const bytes = base64ToBytes(snapshot['data']);
    if (bytes) blob = new Blob([bytes], { type: snapshot['type'] });
  }
  return { ...raw, mask: unpacked, snapshot: blob };
}

/** Same id: the backup's position replaces this browser's only if it was recorded later. */
export function positionBackupIsNewer(existing: Pick<SavedPosition, 'createdAt'>, backup: Pick<SavedPosition, 'createdAt'>): boolean {
  return backup.createdAt > existing.createdAt;
}

/** Same id: a finished copy beats one still in progress; otherwise more rows or a later end wins, a tie keeps this browser's. */
export function sessionBackupIsNewer(existing: SessionRecord, backup: SessionRecord): boolean {
  const existingRunning = existing.inProgress === true;
  const backupRunning = backup.inProgress === true;
  if (existingRunning !== backupRunning) return existingRunning;
  return backup.rows.length > existing.rows.length || backup.startedAt + backup.durationS > existing.startedAt + existing.durationS;
}

export interface RestorePlan<P, S> {
  positions: P[];
  sessions: S[];
  /** Records left alone because this browser already had a newer copy. */
  keptNewer: number;
}

/** Which backup records to write: new ids, and clashing ids only where the backup copy is newer. */
export function planRestore<P extends Pick<SavedPosition, 'id' | 'createdAt'>>(
  existingPositions: readonly P[],
  existingSessions: readonly SessionRecord[],
  backup: { positions: readonly P[]; sessions: readonly SessionRecord[] },
): RestorePlan<P, SessionRecord> {
  const posById = new Map(existingPositions.map((p) => [p.id, p]));
  const sesById = new Map(existingSessions.map((s) => [s.id, s]));
  let keptNewer = 0;
  const positions = backup.positions.filter((p) => {
    const here = posById.get(p.id);
    const write = !here || positionBackupIsNewer(here, p);
    if (!write) keptNewer++;
    return write;
  });
  const sessions = backup.sessions.filter((s) => {
    const here = sesById.get(s.id);
    const write = !here || sessionBackupIsNewer(here, s);
    if (!write) keptNewer++;
    return write;
  });
  return { positions, sessions, keptNewer };
}

/** Adds the backup's positions and sessions to this browser; a same-id record is replaced only by a newer copy, nothing is deleted. */
export async function restoreBackup(contents: BackupContents): Promise<RestorePlan<SavedPosition, SessionRecord>> {
  const plan = planRestore(await listPositions(), await listSessions(), contents);
  for (const p of plan.positions) await savePosition(p);
  for (const s of plan.sessions) await saveSession(s);
  return plan;
}
