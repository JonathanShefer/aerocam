import { useEffect, useState } from 'react';

/**
 * Keeps a closing element mounted long enough to play its exit transition. Entry is CSS
 * `@starting-style`; exit is the `[data-closing]` state, then unmount after `exitMs` (the longest
 * exit transition). Re-opening mid-exit cancels the unmount, so the element turns around from where
 * it is instead of finishing the exit first.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);
  return { mounted: open || mounted, closing: !open && mounted };
}
