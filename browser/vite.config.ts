import { defineConfig } from 'vite';
import { kaitaiDbfWorkerOnly } from './scripts/kaitai-dbfx-worker';
export default defineConfig({
  base: './',
  worker: {
    format: 'es',
    plugins: () => [kaitaiDbfWorkerOnly()],
    rollupOptions: { output: {
      // Keep a lazy parser from importing the stateful worker entry as a
      // dependency. WebKit can otherwise initialize that entry again.
      manualChunks(id) {
        if (/\/src\/(?:local_projection|limits)\.ts$/.test(id) || id.includes('commonjsHelpers.js')) return 'worksheet-core';
      },
    } },
  },
  build: { target: 'es2022', sourcemap: false, modulePreload: false, emptyOutDir: true },
});
