import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
