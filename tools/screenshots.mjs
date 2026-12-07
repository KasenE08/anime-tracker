// Screenshots each layout at iPhone 15 size into docs/screenshots, plus a side-by-side overview.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs/screenshots');
const { LAYOUTS } = await import(join(root, 'js/layouts.js'));

const server = spawn('python3', ['-m', 'http.server', '8767', '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices['iPhone 15'], deviceScaleFactor: 2 })).newPage();
await page.goto('http://127.0.0.1:8767/');
await page.waitForSelector('.card');
for (const [i, l] of LAYOUTS.entries()) {
  // Scroll so the row before the first "In progress" card sits under the top bar: shows all three pill colors.
  await page.evaluate(id => {
    window.__app.applyLayout(id); scrollTo(0, 0);
    const cards = [...document.querySelectorAll('.card')];
    const first = cards.findIndex(c => c.querySelector('.pill').dataset.status === 'progress');
    const cols = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--cols'));
    const target = cards[Math.max(0, first - cols - (first % cols))];
    scrollTo(0, target.getBoundingClientRect().top - document.querySelector('.topbar').offsetHeight - 8);
  }, l.id);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${String(i + 1).padStart(2, '0')}-${l.id}.png`) });
}
// Dropdown open and switcher open, on layout 1.
await page.evaluate(() => { window.__app.applyLayout('midnight'); scrollTo(0, 0); });
await page.locator('.pill').nth(5).click();
await page.waitForTimeout(250);
await page.screenshot({ path: join(out, 'extra-dropdown.png') });
await page.mouse.click(10, 500);
await page.click('#switcher-fab');
await page.waitForTimeout(350);
await page.screenshot({ path: join(out, 'extra-switcher.png') });

// Overview sheet: all 10 phones side by side with their icons.
const img = f => 'data:image/png;base64,' + readFileSync(join(out, f)).toString('base64');
const icon = id => 'data:image/png;base64,' + readFileSync(join(root, 'icons', `${id}-180.png`)).toString('base64');
const cells = LAYOUTS.map((l, i) => `<figure><div class="cap"><img class="ic" src="${icon(l.id)}"><b>${i + 1}. ${l.name}</b></div>
  <img class="ph" src="${img(`${String(i + 1).padStart(2, '0')}-${l.id}.png`)}"></figure>`).join('');
const sheet = await browser.newPage({ viewport: { width: 2050, height: 600 }, deviceScaleFactor: 1 });
await sheet.setContent(`<style>body{margin:0;padding:24px;background:#d9d9e0;font:600 22px -apple-system,system-ui,sans-serif}
  main{display:grid;grid-template-columns:repeat(5,1fr);gap:24px} figure{margin:0}
  .cap{display:flex;align-items:center;gap:10px;margin-bottom:10px} .ic{width:48px;height:48px;border-radius:11px}
  .ph{width:100%;border-radius:22px;box-shadow:0 6px 20px rgba(0,0,0,.2)}</style><main>${cells}</main>`);
await sheet.waitForTimeout(300);
await sheet.screenshot({ path: join(out, 'overview.png'), fullPage: true });
await browser.close();
server.kill();
console.log('screenshots done');
