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
      '/ws': {
        target: 'ws://localhost:4600',
        ws: true,
      },
      '/api': {
        target: 'http://localhost:4600',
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
