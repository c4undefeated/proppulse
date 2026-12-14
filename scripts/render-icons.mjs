// Renders the PWA PNG icons from the SVG marks with the pre-installed Playwright Chromium.
// Usage: node scripts/render-icons.mjs
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// Resolved via require so a globally installed Playwright (NODE_PATH) works too.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mark = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8');
const maskable = readFileSync(resolve(root, 'public/icons/icon-maskable.svg'), 'utf8');

const jobs = [
  { svg: mark, size: 32, out: 'public/icons/favicon-32.png', bg: 'transparent' },
  { svg: mark, size: 192, out: 'public/icons/icon-192.png', bg: 'transparent' },
  { svg: mark, size: 512, out: 'public/icons/icon-512.png', bg: 'transparent' },
  { svg: maskable, size: 512, out: 'public/icons/icon-maskable-512.png', bg: '#0B0E15' },
  // iOS ignores transparency: render on the obsidian canvas with the full-bleed mark
  { svg: maskable, size: 180, out: 'public/icons/apple-touch-icon.png', bg: '#0B0E15' },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const j of jobs) {
  await page.setViewportSize({ width: j.size, height: j.size });
  await page.setContent(
    `<html><body style="margin:0;background:${j.bg}">${j.svg.replace('<svg ', `<svg width="${j.size}" height="${j.size}" `)}</body></html>`,
  );
  await page.screenshot({ path: resolve(root, j.out), omitBackground: j.bg === 'transparent', clip: { x: 0, y: 0, width: j.size, height: j.size } });
  console.log('wrote', j.out);
}
await browser.close();
