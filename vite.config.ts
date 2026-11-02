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

export default defineConfig({
  plugins: [react(), browserConsoleLog()],
  server: { port: 5173, strictPort: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
