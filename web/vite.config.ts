import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // The backend binds 127.0.0.1 only; "localhost" may resolve to ::1 first.
      '/ws': {
        target: 'ws://127.0.0.1:4600',
        ws: true,
      },
      '/api': {
        target: 'http://127.0.0.1:4600',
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
