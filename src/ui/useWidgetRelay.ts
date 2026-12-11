import { useEffect, useRef, useState } from 'react';
import type { WidgetView } from './widgetView';

/** How often the numbers go to the local relay for the Mac mini window. */
const SEND_MS = 500;
/** Set once the rider opened the mini window here: from then on it opens by itself when a ride starts. */
const MINI_USED_KEY = 'aerocam.miniWindowUsed';

/**
 * Sends the ride numbers to this page's own server (`/__aerocam/widget`, dev and preview only),
 * where the native Mac mini window (tools/mini) reads them. Same origin, numbers only. Stops quietly
 * on a server without the relay (the public site, the hosted demo); `available` says whether it is there.
 */
export function useWidgetRelay(view: WidgetView): { available: boolean } {
  const latest = useRef(view);
  latest.current = view;
  // Tells this page apart from other open AeroCam pages (the relay prefers the one that is riding).
  const page = useRef(Math.random().toString(36).slice(2));
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let stopped = false;
    const id = window.setInterval(() => {
      if (stopped) return;
      fetch('/__aerocam/widget', { method: 'POST', body: JSON.stringify({ page: page.current, view: latest.current }), keepalive: true })
        .then((res) => {
          if (res.status === 404 || res.status === 405) {
            stopped = true;
            setAvailable(false);
          } else if (res.ok) setAvailable(true);
        })
        .catch(() => {
          // Server gone for a moment: try again next tick.
        });
    }, SEND_MS);
    return () => window.clearInterval(id);
  }, []);
  return { available };
}

/** Opens the AeroCam Mini Mac app (tools/mini) through its aerocam-mini:// link. */
export function openMiniWindow(): void {
  localStorage.setItem(MINI_USED_KEY, '1');
  window.location.href = 'aerocam-mini://open';
}

/** True once the mini window was opened from this browser. */
export function miniWindowUsed(): boolean {
  return localStorage.getItem(MINI_USED_KEY) === '1';
}
