// Screenshots the app at iPhone 15 size into docs/screenshots (needs network access to AniList covers).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs/screenshots');

const server = spawn('python3', ['-m', 'http.server', '8767', '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();

async function settle(page) {
  // Wait until the covers on screen have loaded.
  await page.waitForFunction(() => [...document.querySelectorAll('.cover img')]
    .filter(i => i.getBoundingClientRect().top < innerHeight).every(i => i.complete), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(400);
}

const page = await (await browser.newContext({ ...devices['iPhone 15'], deviceScaleFactor: 2 })).newPage();
await page.goto('http://127.0.0.1:8767/');
await page.waitForSelector('.card');
await settle(page);
await page.screenshot({ path: join(out, 'portrait-top.png') });

// Scroll to a recognizable stretch of the alphabet.
await page.evaluate(() => {
  const find = () => [...document.querySelectorAll('.card')].find(c => c.querySelector('.card-title').textContent.localeCompare('Attack', 'en') >= 0);
  while (!find() && window.__app.shown < window.__app.view.length) window.__app.renderMore();
  const card = [...document.querySelectorAll('.card')].find(c => c.querySelector('.card-title').textContent.localeCompare('Attack', 'en') >= 0);
  window.scrollTo(0, card.getBoundingClientRect().top + scrollY - document.querySelector('.topbar').offsetHeight - 10);
});
await settle(page);
await page.screenshot({ path: join(out, 'portrait-scrolled.png') });

await page.locator('.pill').nth(9).click();
await page.waitForTimeout(250);
await page.screenshot({ path: join(out, 'portrait-dropdown.png') });

const land = await (await browser.newContext({ ...devices['iPhone 15 landscape'], deviceScaleFactor: 2 })).newPage();
await land.goto('http://127.0.0.1:8767/');
await land.waitForSelector('.card');
await settle(land);
await land.screenshot({ path: join(out, 'landscape.png') });

await browser.close();
server.kill();
console.log('screenshots done');
