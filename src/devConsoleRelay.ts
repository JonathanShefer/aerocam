/**
 * Dev only: copies browser console errors/warnings to the local Vite dev server, which appends
 * them to logs/browser-console.log so they can be read without opening the browser's console.
 * Goes only to the localhost dev server; never active in a production build.
 */

export const DEV_LOG_EVENT = 'aerocam:console';

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}${value.stack ? `\n${value.stack}` : ''}`;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function installConsoleRelay(send: (event: string, data: { level: string; text: string }) => void): void {
  const relay = (level: string, args: unknown[]) => {
    try {
      send(DEV_LOG_EVENT, { level, text: args.map(describe).join(' ') });
    } catch {
      // Dev server gone: nothing to do.
    }
  };
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      relay(level, args);
    };
  }
  window.addEventListener('error', (e) => relay('uncaught', [e.error ?? e.message]));
  window.addEventListener('unhandledrejection', (e) => relay('unhandled-rejection', [e.reason]));
  relay('info', [`page loaded: ${navigator.userAgent}`]);
}
