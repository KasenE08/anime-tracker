// Renders icons/src/*.svg to PNGs (180 for iOS home screen, 192/512 for the manifest).
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'icons/src');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const f of readdirSync(src).filter(f => f.endsWith('.svg'))) {
  const svg = readFileSync(join(src, f), 'utf8');
  for (const size of [180, 192, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await page.screenshot({ path: join(root, 'icons', `${f.replace('.svg', '')}-${size}.png`), clip: { x: 0, y: 0, width: size, height: size } });
  }
}
await browser.close();
console.log('icons built');
