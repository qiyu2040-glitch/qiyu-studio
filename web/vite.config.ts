import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('three/build/three.core')) return 'vendor-three-core';
            if (id.includes('node_modules/three/')) return 'vendor-three';
            if (id.includes('node_modules/lucide-react/')) return 'vendor-icons';
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/scheduler/') ||
              id.includes('node_modules/zustand/')
            ) {
              return 'vendor-react';
            }
            return 'vendor-misc';
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:3090',
      '/media': 'http://127.0.0.1:3090',
      '/exports': 'http://127.0.0.1:3090',
      '/ws': {
        target: 'ws://127.0.0.1:3090',
        ws: true,
      },
    },
  },
});
