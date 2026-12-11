import { appendFileSync, mkdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Dev only: browser console errors/warnings → logs/browser-console.log (see src/devConsoleRelay.ts). */
function browserConsoleLog(): Plugin {
  return {
    name: 'aerocam-browser-console-log',
    apply: 'serve',
    configureServer(server) {
      mkdirSync('logs', { recursive: true });
      server.ws.on('aerocam:console', (data: { level?: unknown; text?: unknown }) => {
        const line = `${new Date().toISOString()} [${String(data.level)}] ${String(data.text)}\n`;
        appendFileSync('logs/browser-console.log', line);
      });
    },
  };
}

/**
 * Local relay for the Mac mini window (tools/mini): the page POSTs its three ride numbers here and the
 * native window GETs them. Same origin, localhost only, numbers only — never frames or masks.
 */
function widgetRelay(): Plugin {
  // Latest numbers per open AeroCam page; a page that is riding wins over one that is not.
  const pages = new Map<string, { view: { state?: string }; debug: unknown; at: number }>();
  const handler = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/__aerocam/widget')) return next();
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    if (!local) {
      res.statusCode = 403;
      return res.end();
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString();
        if (body.length > 2000) req.destroy();
      });
      req.on('end', () => {
        try {
          const { page, view, debug } = JSON.parse(body) as { page?: unknown; view?: { state?: string }; debug?: unknown };
          if (typeof page !== 'string' || typeof view !== 'object' || view === null) throw new Error('bad');
          pages.set(page.slice(0, 40), { view, debug: debug ?? null, at: Date.now() });
          res.statusCode = 204;
        } catch {
          res.statusCode = 400;
        }
        res.end();
      });
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const now = Date.now();
    for (const [id, p] of pages) if (now - p.at > 10_000) pages.delete(id);
    const all = [...pages.values()].sort((a, b) => b.at - a.at);
    const pick = all.find((p) => p.view.state !== 'idle') ?? all[0];
    res.end(JSON.stringify({ ageMs: pick ? now - pick.at : null, view: pick?.view ?? {}, debug: pick?.debug ?? null }));
  };
  return {
    name: 'aerocam-widget-relay',
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

/**
 * Content security policy: the browser itself refuses to send anything to another host
 * (connect-src 'self'), so no frame, mask or number can leave the computer even by mistake.
 * Dev adds the inline React refresh script and the Vite socket. The hosted demo is left alone.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'aerocam-csp',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (process.env['VITE_DEMO'] === '1') return html;
        const dev = ctx.server !== undefined;
        const policy = [
          "default-src 'self'",
          `script-src 'self' 'wasm-unsafe-eval'${dev ? " 'unsafe-inline'" : ''}`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' blob: data:",
          "media-src 'self' blob: mediastream:",
          `connect-src 'self'${dev ? ' ws://localhost:5173' : ''}`,
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        return { html, tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }] };
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), browserConsoleLog(), contentSecurityPolicy(), widgetRelay()],
  server: { port: 5173, strictPort: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
