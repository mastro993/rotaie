import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs on the Rotaie server (pnpm dev starts both); Vite proxies it.
const api = process.env.ROTAIE_API ?? 'http://127.0.0.1:8736';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: api, changeOrigin: true } },
  },
  preview: {
    proxy: { '/api': { target: api, changeOrigin: true } },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 1100,
    rolldownOptions: {
      output: {
        // MapLibre is most of the bundle and changes rarely: keep it in its own cacheable file.
        codeSplitting: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ },
            { name: 'vendor', test: /node_modules/ },
          ],
        },
      },
    },
  },
});
