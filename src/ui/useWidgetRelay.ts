import { useEffect, useRef } from 'react';
import type { WidgetView } from './widgetView';

/** How often the numbers go to the local relay for the Mac mini window. */
const SEND_MS = 500;

/**
 * Sends the three ride numbers to this page's own server (`/__aerocam/widget`, dev and preview only),
 * where the native Mac mini window (tools/mini) reads them. Same origin, numbers only. Stops quietly
 * on a server without the relay (the public site).
 */
export function useWidgetRelay(view: WidgetView, debug: unknown = null): void {
  const latest = useRef(view);
  // Tells this page apart from other open AeroCam pages (the relay prefers the one that is riding).
  const page = useRef(Math.random().toString(36).slice(2));
  latest.current = view;
  const why = useRef(debug);
  why.current = debug;
  useEffect(() => {
    let stopped = false;
    const id = window.setInterval(() => {
      if (stopped) return;
      fetch('/__aerocam/widget', { method: 'POST', body: JSON.stringify({ page: page.current, view: latest.current, debug: why.current }), keepalive: true })
        .then((res) => {
          if (res.status === 404 || res.status === 405) stopped = true;
        })
        .catch(() => {
          // Server gone for a moment: try again next tick.
        });
    }, SEND_MS);
    return () => window.clearInterval(id);
  }, []);
}
