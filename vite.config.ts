import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { buildMockDataset } from './src/data/mockData';

const root = dirname(fileURLToPath(import.meta.url));

/**
 * 20i deploy helper: after `vite build`, copy the PHP API into dist/api and write the mock
 * dataset the PHP endpoints serve while USE_MOCK_DATA = true. Upload dist/ to public_html.
 * config.php / config.local.php (real credentials) are never copied: CI generates config.php
 * from GitHub Secrets, and config.local.php is created by hand on the server if needed.
 */
function shipPhpApi(): Plugin {
  return {
    name: 'proppulse-ship-php-api',
    apply: 'build',
    closeBundle() {
      const src = resolve(root, 'api');
      const out = resolve(root, 'dist/api');
      if (!existsSync(src)) return;
      cpSync(src, out, {
        recursive: true,
        filter: (path) => !/[\\/]config(\.local)?\.php$/.test(path) && !/[\\/]data[\\/]mock-data\.json$/.test(path),
      });
      mkdirSync(resolve(out, 'data'), { recursive: true });
      writeFileSync(resolve(out, 'data/mock-data.json'), JSON.stringify(buildMockDataset()));
      // Keep the SQL schema next to the API for phpMyAdmin import convenience (blocked from the web by .htaccess).
      cpSync(resolve(root, 'database'), resolve(out, 'database'), { recursive: true });
    },
  };
}

/**
 * Stamp a per-build id into dist/sw.js. Without it sw.js is byte-identical across deploys, the
 * browser never sees a new worker, and installed (Home Screen) users would never get the update toast.
 */
function stampServiceWorker(): Plugin {
  const id = (process.env.GITHUB_SHA ?? '').slice(0, 12) || Date.now().toString(36);
  return {
    name: 'proppulse-stamp-sw',
    apply: 'build',
    closeBundle() {
      const sw = resolve(root, 'dist/sw.js');
      if (!existsSync(sw)) return;
      writeFileSync(sw, readFileSync(sw, 'utf8').replaceAll('__BUILD_ID__', id));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), shipPhpApi(), stampServiceWorker()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['recharts'],
        },
      },
    },
  },
  server: {
    port: 5173,
    // When running `php -S 127.0.0.1:8080 -t .` alongside `npm run dev`, proxy API calls to PHP.
    proxy: {
      '/api': { target: 'http://127.0.0.1:8080', changeOrigin: true },
    },
  },
});
