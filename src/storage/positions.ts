import { POSITION_KINDS, type PositionKind } from '../metrics/positionKind';
import type { Point, RecordedTarget, UpperBody } from '../metrics/targetRecorder';
import { isRecord, positive } from './validate';

/**
 * Mask settings a position was recorded with. The silhouette edge depends on them (a heavier
 * lightness weight takes in more shadow), so a target from another session with other settings
 * reads a few % off even when the rider is in exactly the same position.
 */
export interface DetectionSnapshot {
  lightnessWeight: number;
  minColorDistance: number;
  sensitivity: number;
  usePersonMask: boolean;
}

/** Settings far enough apart to shift the silhouette edge visibly. */
export function detectionDiffers(a: DetectionSnapshot, b: DetectionSnapshot): boolean {
  const ratio = (x: number, y: number) => Math.max(x, y) / Math.max(1e-9, Math.min(x, y));
  return (
    Math.abs(a.lightnessWeight - b.lightnessWeight) > 0.05 ||
    ratio(a.minColorDistance, b.minColorDistance) > 1.25 ||
    Math.abs(a.sensitivity - b.sensitivity) > 0.25 ||
    a.usePersonMask !== b.usePersonMask
  );
}

/** Longest name the form takes; a longer one from a backup file is cut when read. */
export const POSITION_NAME_MAX = 60;

/** A saved target position. Stored only in this browser's IndexedDB. */
export interface SavedPosition {
  id: string;
  name: string;
  /** Aero positions can be the target; base bar / climbing ones are only recognised. Older records: aero. */
  kind: PositionKind;
  createdAt: number;
  areaPx: number;
  areaM2: number | null;
  metersPerPixel: number | null;
  cameraWidth: number;
  cameraHeight: number;
  mask: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  markerCenter: Point | null;
  /** Upper-body reference; null for positions saved before it existed. */
  upper: UpperBody | null;
  /** How steady it was held while recorded (0.01 = ±1 %); null for older positions. */
  steadiness: number | null;
  /** Mask settings when recorded; null for older positions. */
  detection: DetectionSnapshot | null;
  /** JPEG of the camera frame at the end of the recording (raw, not mirrored). */
  snapshot: Blob | null;
}

export function positionFromRecording(
  rec: RecordedTarget,
  name: string,
  snapshot: Blob | null,
  now = Date.now(),
  kind: PositionKind = 'aero',
  detection: DetectionSnapshot | null = null,
): SavedPosition {
  return {
    id: `pos-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || 'Position',
    kind,
    createdAt: now,
    areaPx: rec.areaPx,
    areaM2: rec.areaM2,
    metersPerPixel: rec.metersPerPixel,
    cameraWidth: rec.cameraWidth,
    cameraHeight: rec.cameraHeight,
    mask: rec.mask,
    maskWidth: rec.maskWidth,
    maskHeight: rec.maskHeight,
    markerCenter: rec.markerCenter,
    upper: rec.upper,
    steadiness: rec.steadiness,
    detection,
    snapshot,
  };
}


const positiveInt = (v: unknown): v is number => positive(v) && Number.isInteger(v);

/** Validate a stored record; anything malformed is dropped rather than crashing the app. */
export function parsePosition(v: unknown): SavedPosition | null {
  if (!isRecord(v)) return null;
  const { id, name, createdAt, areaPx, areaM2, metersPerPixel, cameraWidth, cameraHeight, mask, maskWidth, maskHeight, markerCenter, snapshot } = v;
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || typeof createdAt !== 'number') return null;
  if (!positive(areaPx) || !positiveInt(cameraWidth) || !positiveInt(cameraHeight)) return null;
  if (!positiveInt(maskWidth) || !positiveInt(maskHeight)) return null;
  if (!(mask instanceof Uint8Array) || mask.length !== maskWidth * maskHeight) return null;
  if (areaM2 !== null && !positive(areaM2)) return null;
  if (metersPerPixel !== null && !positive(metersPerPixel)) return null;
  let center: Point | null = null;
  if (isRecord(markerCenter) && typeof markerCenter['x'] === 'number' && typeof markerCenter['y'] === 'number') {
    center = { x: markerCenter['x'], y: markerCenter['y'] };
  }
  let upperBody: UpperBody | null = null;
  const up = v['upper'];
  if (isRecord(up)) {
    const { splitRow, areaPx: ua, areaM2: um, headHeightPx, widthPx } = up;
    if ([splitRow, ua, headHeightPx, widthPx].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      upperBody = {
        splitRow: splitRow as number,
        areaPx: ua as number,
        areaM2: typeof um === 'number' ? um : null,
        headHeightPx: headHeightPx as number,
        widthPx: widthPx as number,
        centerXPx: typeof up['centerXPx'] === 'number' ? up['centerXPx'] : null,
      };
    }
  }
  const steady = v['steadiness'];
  const det = v['detection'];
  const detection: DetectionSnapshot | null =
    isRecord(det) &&
    positive(det['lightnessWeight']) &&
    positive(det['minColorDistance']) &&
    positive(det['sensitivity']) &&
    typeof det['usePersonMask'] === 'boolean'
      ? {
          lightnessWeight: det['lightnessWeight'],
          minColorDistance: det['minColorDistance'],
          sensitivity: det['sensitivity'],
          usePersonMask: det['usePersonMask'],
        }
      : null;
  const blob = typeof Blob !== 'undefined' && snapshot instanceof Blob ? snapshot : null;
  const kind = (POSITION_KINDS as readonly unknown[]).includes(v['kind']) ? (v['kind'] as PositionKind) : 'aero';
  return {
    id,
    name: name.slice(0, POSITION_NAME_MAX),
    kind,
    createdAt,
    areaPx,
    areaM2: areaM2 as number | null,
    metersPerPixel: metersPerPixel as number | null,
    cameraWidth,
    cameraHeight,
    mask,
    maskWidth,
    maskHeight,
    markerCenter: center,
    upper: upperBody,
    steadiness: typeof steady === 'number' && Number.isFinite(steady) && steady >= 0 ? steady : null,
    detection,
    snapshot: blob,
  };
}

export type CompareBasis = 'm2' | 'px';

export interface ComparedPosition {
  position: SavedPosition;
  /** Value used for sorting (m² or camera px). */
  value: number;
  /** Change vs. the most compact position (0 for the best). */
  deltaVsBest: number;
}

/**
 * Compare mode: sorted by area, smallest first. Uses m² when every position is calibrated
 * (comparable across sessions); otherwise pixels, only among positions from the same resolution
 * as the first one — the others are left out.
 */
export function comparePositions(positions: readonly SavedPosition[]): { basis: CompareBasis; rows: ComparedPosition[] } {
  const allM2 = positions.length > 0 && positions.every((p) => p.areaM2 !== null);
  let basis: CompareBasis = 'm2';
  let usable = [...positions];
  if (!allM2) {
    basis = 'px';
    const first = positions[0];
    usable = first ? positions.filter((p) => p.cameraWidth === first.cameraWidth && p.cameraHeight === first.cameraHeight) : [];
  }
  const value = (p: SavedPosition) => (basis === 'm2' ? p.areaM2! : p.areaPx);
  usable.sort((a, b) => value(a) - value(b));
  const best = usable[0] ? value(usable[0]) : 0;
  return { basis, rows: usable.map((p) => ({ position: p, value: value(p), deltaVsBest: best > 0 ? value(p) / best - 1 : 0 })) };
}

const DB_NAME = 'aerocam';
/** v2 added the sessions store. */
const DB_VERSION = 2;
const STORE = 'positions';
export const SESSIONS_STORE = 'sessions';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // A newer version opened in another tab: let it upgrade instead of blocking it.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('AeroCam is open in another tab with an older version — close it and reload.'));
  });
}

function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return runOn(STORE, mode, op);
}

/** One request in one transaction on `storeName` of the app's database. */
export function runOn<T>(storeName: string, mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const req = op(tx.objectStore(storeName));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction failed'));
        };
        // Aborts (disk full, quota) do not always raise an error event first.
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        };
      }),
  );
}

/** All saved positions, oldest first. */
export async function listPositions(): Promise<SavedPosition[]> {
  const raw = await run<unknown[]>('readonly', (s) => s.getAll());
  return raw
    .map(parsePosition)
    .filter((p): p is SavedPosition => p !== null)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function savePosition(p: SavedPosition): Promise<void> {
  await run('readwrite', (s) => s.put(p));
}

export async function deletePosition(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id));
}
