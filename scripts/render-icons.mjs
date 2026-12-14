// Renders the PWA PNG icons from the SVG marks with the pre-installed Playwright Chromium.
// Also renders the iOS launch screens (apple-touch-startup-image) into public/splash/.
// Usage: node scripts/render-icons.mjs  (npm run icons)
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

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

// iPhone portrait viewports (CSS px) and pixel ratios. iOS only shows a launch image whose
// media query matches the device exactly, so each size gets its own PNG (index.html links them all).
export const SPLASH = [
  { w: 440, h: 956, r: 3, devices: 'iPhone 16 Pro Max, 17 Pro Max' },
  { w: 420, h: 912, r: 3, devices: 'iPhone Air' },
  { w: 402, h: 874, r: 3, devices: 'iPhone 16 Pro, 17, 17 Pro' },
  { w: 430, h: 932, r: 3, devices: 'iPhone 14 Pro Max, 15 Plus / Pro Max, 16 Plus' },
  { w: 393, h: 852, r: 3, devices: 'iPhone 14 Pro, 15, 15 Pro, 16' },
  { w: 428, h: 926, r: 3, devices: 'iPhone 12 / 13 Pro Max, 14 Plus' },
  { w: 390, h: 844, r: 3, devices: 'iPhone 12, 13, 14, 16e' },
  { w: 375, h: 812, r: 3, devices: 'iPhone X, XS, 11 Pro, 12 / 13 mini' },
  { w: 414, h: 896, r: 3, devices: 'iPhone XS Max, 11 Pro Max' },
  { w: 414, h: 896, r: 2, devices: 'iPhone XR, 11' },
  { w: 414, h: 736, r: 3, devices: 'iPhone 6s / 7 / 8 Plus' },
  { w: 375, h: 667, r: 2, devices: 'iPhone SE (2nd / 3rd gen), 6s / 7 / 8' },
  { w: 320, h: 568, r: 2, devices: 'iPhone SE (1st gen)' },
];
export const splashFile = (s) => `splash/launch-${s.w * s.r}x${s.h * s.r}.png`;

const pulse = 'M10 34H21L25.5 24L31 44L36.5 16L41.5 38L44.5 34H54';
const font = readFileSync(resolve(root, 'node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2')).toString('base64');
// Glowing Volt Lime pulse mark (the app icon's mark, without its tile) centred on the app background #080D16.
const splashHtml = (w) => {
  const mark = Math.round(w * 0.34);
  return `<html><head><style>
  @font-face { font-family: SG; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 300 700; }
  html, body { margin: 0; height: 100%; background: #080D16; overflow: hidden; }
  body { display: grid; place-items: center; }
  .glow { position: absolute; left: 50%; top: 50%; width: ${mark * 2.4}px; height: ${mark * 2.4}px; transform: translate(-50%, -58%);
    background: radial-gradient(closest-side, rgba(187,255,0,.16), rgba(187,255,0,.05) 55%, rgba(187,255,0,0)); }
  .stack { position: relative; display: flex; flex-direction: column; align-items: center; gap: ${Math.round(mark * 0.12)}px; margin-top: -${Math.round(mark * 0.25)}px; }
  .word { font-family: SG; font-weight: 600; font-size: ${Math.round(mark * 0.21)}px; letter-spacing: -0.02em; color: #F8FAFC; }
  .word b { color: #BBFF00; font-weight: 600; }
</style></head><body><div class="glow"></div><div class="stack">
  <svg width="${mark}" height="${Math.round(mark * 0.6)}" viewBox="6 12 52 36" xmlns="http://www.w3.org/2000/svg">
    <defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>
    <path d="${pulse}" fill="none" stroke="#BBFF00" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" opacity=".6" filter="url(#b)"/>
    <path d="${pulse}" fill="none" stroke="#BBFF00" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="54" cy="34" r="2.6" fill="#BBFF00"/>
  </svg>
  <div class="word">Prop<b>Pulse</b></div>
</div></body></html>`;
};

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
await page.close();

mkdirSync(resolve(root, 'public/splash'), { recursive: true });
for (const r of [2, 3]) {
  const ctx = await browser.newContext({ deviceScaleFactor: r });
  const p = await ctx.newPage();
  for (const s of SPLASH.filter((x) => x.r === r)) {
    await p.setViewportSize({ width: s.w, height: s.h });
    await p.setContent(splashHtml(s.w));
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: resolve(root, 'public', splashFile(s)) });
    console.log('wrote', splashFile(s), `(${s.devices})`);
  }
  await ctx.close();
}
await browser.close();

// The launch screens hold under ~2,000 colours (dark canvas + one glow), so a 256-colour palette PNG is
// visually identical at about a fifth of the size. Uses Python Pillow when available; otherwise the
// lossless PNGs are kept as rendered.
const files = SPLASH.map((s) => resolve(root, 'public', splashFile(s)));
const py = `import sys
from PIL import Image
for f in sys.argv[1:]:
    Image.open(f).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)`;
const q = spawnSync('python3', ['-c', py, ...files], { stdio: 'inherit' });
console.log(q.status === 0 ? 'optimised launch screens to 256-colour PNGs' : 'python3 + Pillow not found: launch screens left as lossless PNGs');
