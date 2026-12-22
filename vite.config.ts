/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import type { Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** Writes this version and the list of built files into dist/sw.js, so the installed app stores all of itself. */
function precacheList(): Plugin {
  let files: string[] = [];
  let outDir = 'dist';
  return {
    name: 'northstar-precache',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    generateBundle(_, bundle) { files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.endsWith('.html')); },
    closeBundle() {
      const sw = `${outDir}/sw.js`;
      if (!existsSync(sw) || !files.length) return;
      const list = files.sort().map((f) => JSON.stringify(`./${f}`)).join(', ');
      writeFileSync(sw, readFileSync(sw, 'utf8').replace('__VERSION__', pkg.version).replace('/*__PRECACHE__*/', list));
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/; the desktop app and dev server use /.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), tailwindcss(), precacheList()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version) },
  // Tauri expects a fixed port and doesn't want the screen cleared.
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    // exceljs (~920 kB) is the only bigger file, and it loads only when you export to Excel.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Libraries in their own files: they rarely change between releases, so the installed web app (phone)
        // keeps them cached and an update only downloads the app's own code. Also smaller pieces to parse.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|react-smooth|decimal\.js-light|lodash|eventemitter3|tiny-invariant|recharts-scale|fast-equals|react-is|clsx)[\\/]/.test(id)) return 'vendor-charts';
          if (/[\\/]node_modules[\\/](dexie|dexie-react-hooks|zod)[\\/]/.test(id)) return 'vendor-data';
          if (/[\\/]node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/.test(id)) return 'vendor-motion';
          return undefined;
        },
      },
    },
  },
  // The Coach runs in a module worker (src/coach/coach.worker.ts).
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
