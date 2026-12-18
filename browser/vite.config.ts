import { defineConfig } from 'vite';
import { kaitaiDbfWorkerOnly } from './scripts/kaitai-dbfx-worker';
export default defineConfig({
  base: './',
  worker: { format: 'es', plugins: () => [kaitaiDbfWorkerOnly()] },
  build: { target: 'es2022', sourcemap: false, modulePreload: false, emptyOutDir: true },
});
