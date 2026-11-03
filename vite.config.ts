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
  plugins: [react(), browserConsoleLog(), contentSecurityPolicy()],
  server: { port: 5173, strictPort: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
