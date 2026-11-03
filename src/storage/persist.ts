/**
 * Browsers may clear a site's IndexedDB when the disk runs low, unless the site asked to keep it.
 * AeroCam's positions and session history live only there, so ask once at start.
 */
export type PersistState = 'persistent' | 'best-effort' | 'unsupported';

export async function ensurePersistentStorage(): Promise<PersistState> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage?.persisted || !storage.persist) return 'unsupported';
  try {
    if (await storage.persisted()) return 'persistent';
    return (await storage.persist()) ? 'persistent' : 'best-effort';
  } catch {
    return 'best-effort';
  }
}
