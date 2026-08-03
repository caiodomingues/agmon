import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const { serverPort } = JSON.parse(
  readFileSync(new URL('../config/harnesses.json', import.meta.url), 'utf8'),
) as { serverPort: number };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // The backend only trusts this exact dev origin, so a silent fallback to
    // 5174 would make every request fail with an unexplained 403.
    strictPort: true,
    proxy: {
      // The backend binds 127.0.0.1 only; "localhost" may resolve to ::1 first.
      '/ws': {
        target: `ws://127.0.0.1:${serverPort}`,
        ws: true,
      },
      '/api': {
        target: `http://127.0.0.1:${serverPort}`,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          graph: ['reactflow', '@dagrejs/dagre'],
        },
      },
    },
  },
});
