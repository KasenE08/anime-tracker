// Renders iOS launch screens (shown while the home-screen app starts) into icons/splash/,
// one per iPhone screen size, portrait and landscape, and prints the <link> tags for index.html.
// Run: npm run splash
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'icons/splash');
mkdirSync(out, { recursive: true });

// CSS width x height (portrait) and pixel ratio of each iPhone screen size.
export const SCREENS = [
  [440, 956, 3], // 16/17 Pro Max
  [430, 932, 3], // 14 Pro Max, 15/16 Plus, 15 Pro Max
  [428, 926, 3], // 12/13 Pro Max, 14 Plus
  [420, 912, 3], // Air
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [390, 844, 3], // 12, 13, 14, 16e
  [375, 812, 3], // X, XS, 11 Pro, 12/13 mini
  [375, 667, 2], // SE, 8
];

const icon = readFileSync(join(root, 'icons/src/app.svg'), 'utf8');
const html = (w, h) => `<html><body style="margin:0;width:${w}px;height:${h}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;
  background:#fff;font-family:ui-serif,Georgia,serif">
  <div style="width:120px;height:120px;border-radius:27px;overflow:hidden;border:3px solid #0b0b0b;box-shadow:4px 4px 0 #0b0b0b">${icon.replace('<svg ', '<svg width="114" height="114" ')}</div>
  <div style="font-size:28px;font-weight:800;font-style:italic;text-transform:uppercase;letter-spacing:-.02em;color:#0b0b0b">Anime Tracker</div>
</body></html>`;

const browser = await chromium.launch();
const tags = [];
for (const [w, h, r] of SCREENS) {
  for (const land of [false, true]) {
    const [cw, ch] = land ? [h, w] : [w, h];
    const page = await browser.newPage({ viewport: { width: cw, height: ch }, deviceScaleFactor: r });
    await page.setContent(html(cw, ch));
    const file = `splash-${cw * r}x${ch * r}.png`;
    await page.screenshot({ path: join(out, file) });
    await page.close();
    tags.push(`<link rel="apple-touch-startup-image" href="icons/splash/${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: ${land ? 'landscape' : 'portrait'})">`);
  }
}
await browser.close();
console.log(tags.join('\n'));
