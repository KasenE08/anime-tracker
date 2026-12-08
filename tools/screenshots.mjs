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
  const find = () => [...document.querySelectorAll('.card')].find(c => c.querySelector('.card-title').textContent.localeCompare('Dr', 'en') >= 0);
  while (!find() && window.__app.shown < window.__app.view.length) window.__app.renderMore();
  const card = [...document.querySelectorAll('.card')].find(c => c.querySelector('.card-title').textContent.localeCompare('Dr', 'en') >= 0);
  window.scrollTo(0, card.getBoundingClientRect().top + scrollY - document.querySelector('.topbar').offsetHeight - 10);
});
await settle(page);
await page.screenshot({ path: join(out, 'portrait-scrolled.png') });

await page.locator('.pill').nth(9).click();
await page.waitForTimeout(250);
await page.screenshot({ path: join(out, 'portrait-dropdown.png') });

// Phase 3: mark a few franchises, show the toast, the long-press group view and the backup sheet.
const mark = async (title, status) => {
  await page.evaluate(t => {
    while (![...document.querySelectorAll('.card')].some(c => c.querySelector('.card-title').textContent === t) && window.__app.shown < window.__app.view.length) window.__app.renderMore();
  }, title);
  await page.locator('.card', { has: page.locator('.card-title', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first().locator('.pill').click();
  await page.click(`#status-menu button[data-status="${status}"]`);
};
for (const [t, s] of [['Naruto', 'watched'], ['Dragon Ball', 'watched'], ['Attack on Titan', 'watched'], ['ONE PIECE', 'progress'], ['JUJUTSU KAISEN', 'progress'], ['Death Note', 'watched']]) await mark(t, s);
await page.evaluate(() => scrollTo(0, 0));
await settle(page);
await page.screenshot({ path: join(out, 'marked-with-toast.png') });

const naruto = page.locator('.card', { has: page.locator('.card-title', { hasText: /^Naruto$/ }) }).locator('.cover');
const nb = await naruto.boundingBox();
await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2);
await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
await page.waitForFunction(() => [...document.querySelectorAll('#group-sheet img')].every(i => i.complete), null, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(300);
await page.screenshot({ path: join(out, 'long-press-group.png') });
await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } });
await page.click('#backup-btn');
await page.waitForTimeout(300);
await page.screenshot({ path: join(out, 'backup.png') });
await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } });

// Phase 4: search, sort, filter.
await page.fill('#search-input', 'boruto');
await page.waitForTimeout(400);
await page.locator('#search-input').blur();
await settle(page);
await page.screenshot({ path: join(out, 'search.png') });
await page.click('#results-reset');
await page.click('#sort-btn');
await page.waitForTimeout(350);
await page.screenshot({ path: join(out, 'sort.png') });
await page.click('#sort-list [data-sort="popular"]');
await page.click('#filter-btn');
for (const sel of ['[data-group="format"][data-value="T"]', '[data-group="decade"][data-value="2010"]', `[data-group="genre"][data-value="0"]`]) await page.click(`#filter-body .chip${sel}`);
await page.evaluate(() => { document.getElementById('filter-body').scrollTop = 0; });
await page.waitForTimeout(350);
await page.screenshot({ path: join(out, 'filter.png') });
await page.click('#filter-apply');
await settle(page);
await page.screenshot({ path: join(out, 'filtered-results.png') });

// Phase 5: update bar (shown by hand here; the tests cover the real update flow).
await page.click('#results-reset');
await page.click('#sort-btn');
await page.click('#sort-list [data-sort="status"]');
await page.evaluate(() => { document.getElementById('update-bar').hidden = false; document.body.classList.add('has-update'); });
await settle(page);
await page.screenshot({ path: join(out, 'update-bar.png') });

const land = await (await browser.newContext({ ...devices['iPhone 15 landscape'], deviceScaleFactor: 2 })).newPage();
await land.goto('http://127.0.0.1:8767/');
await land.waitForSelector('.card');
await settle(land);
await land.screenshot({ path: join(out, 'landscape.png') });

await browser.close();
server.kill();
console.log('screenshots done');
