import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import react from '@vitejs/plugin-react';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);
await rm(at('dist'), { recursive: true, force: true });
await Promise.all([
  esbuild({
    entryPoints: [at('src/main/main.ts'), at('src/main/library.worker.ts'), at('src/main/image.worker.ts'), at('src/preload/preload.ts'), at('src/server/server.ts')],
    outdir: at('dist/main'), entryNames: '[name]', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node24',
    external: ['electron', 'sharp', 'libheif-js', 'texture2ddecoder-wasm', 'node:sqlite'], logLevel: 'warning',
  }),
  vite({
    root: at('src/renderer'), configFile: false, base: './', logLevel: 'warn', plugins: [react()],
    build: { outDir: at('dist/renderer'), emptyOutDir: true, target: ['chrome120', 'safari17'], assetsInlineLimit: 0, chunkSizeWarningLimit: 3000,
      rollupOptions: { input: { index: at('src/renderer/index.html'), grab: at('src/renderer/grab.html') } } },
  }),
]);
console.log('Built dist/');
