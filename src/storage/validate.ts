/** Shared checks for data read back from storage or from a backup file. */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const positive = (v: unknown): v is number => finite(v) && v > 0;
