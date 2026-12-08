// App checks: serves the folder locally and drives Chromium at iPhone 15 size (3x scale).
// Run: npm test
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8765;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}/`; // BASE_URL=https://... to test the live site
const catalog = JSON.parse(readFileSync(join(root, 'data/catalog.json'), 'utf8'));

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();

// Layout measurements shared by portrait and landscape checks.
const measure = () => {
  const cards = [...document.querySelectorAll('.card')];
  const firstTop = cards[0].getBoundingClientRect().top;
  const onScreen = cards.slice(0, 40);
  return {
    cols: cards.filter(c => Math.abs(c.getBoundingClientRect().top - firstTop) < 4).length,
    pillClipped: onScreen.filter(c => { const l = c.querySelector('.pill-label'); return l.scrollWidth > l.clientWidth + 1; }).length,
    orderOk: onScreen.every(c => { const [t, cv, p] = ['.card-title', '.cover', '.pill'].map(s => c.querySelector(s).getBoundingClientRect()); return t.top < cv.top && cv.bottom <= p.top + 1; }),
    hOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
};

try {
  console.log('Static files');
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  check('manifest is standalone with relative start_url', manifest.display === 'standalone' && manifest.start_url === './');
  check('manifest icons exist', manifest.icons.every(i => existsSync(join(root, i.src))));
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  check('service worker precaches the catalog', sw.includes("'data/catalog.json'"));

  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

  await page.goto(BASE);
  await page.waitForSelector('.card', { timeout: 15000 });

  console.log('App shell');
  check('page title', (await page.title()) === 'Anime Tracker');
  check('home-screen icon is Layout 6 (Manga Ink)', (await page.getAttribute('link[rel="apple-touch-icon"]', 'href')) === 'icons/manga-180.png');
  check('layout switcher is gone', (await page.$('#switcher-fab')) === null);
  check('service worker activates', await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active));

  console.log('Catalog in the app');
  const n = catalog.groups.length;
  check(`one card per franchise group (${n.toLocaleString('en')})`, await page.evaluate(() => window.__app.items.length) === n);
  check('total shown in the top bar', (await page.textContent('#total')).replace(/\D/g, '') === String(n));
  const counts = await page.$$eval('.count .n', ns => ns.map(x => +x.textContent.replace(/\D/g, '')));
  check('everything starts as Never seen', counts[0] === 0 && counts[1] === 0 && counts[2] === n, String(counts));
  const first = await page.$$eval('.card', cs => cs.length);
  check('first batch renders quickly (not all cards at once)', first > 0 && first < n);
  const titles = await page.$$eval('.card-title', ts => ts.map(t => t.textContent));
  const sorted = [...titles].sort(new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true }).compare);
  check('default sort A-Z within Never seen', titles.join('|') === sorted.join('|'));

  // English title with romaji fallback.
  const noEnglish = catalog.groups.find(g => !g.e.some(e => e.t !== e.r) && g.t === g.r && /[a-z]/.test(g.r));
  check('romaji is used when there is no English title', !!noEnglish);

  // Scroll to load more.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(400);
  const more = await page.$$eval('.card', cs => cs.length);
  check('scrolling down loads more cards', more > first, `${first} -> ${more}`);

  console.log('Portrait layout');
  await page.evaluate(() => window.scrollTo(0, 0));
  const p = await page.evaluate(measure);
  check(`4 columns in portrait (got ${p.cols})`, p.cols === 4);
  check('title above cover above pill', p.orderOk);
  check('pill labels not clipped', p.pillClipped === 0);
  check('no sideways scrolling', !p.hOverflow);
  const trunc = await page.evaluate(() => [...document.querySelectorAll('.card-title')].some(t => t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).textOverflow === 'ellipsis'));
  check('long names are cut with "..."', trunc);

  console.log('Cover images');
  await page.waitForTimeout(2500);
  const covers = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('.cover img')].slice(0, 12);
    return { n: imgs.length, loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length, host: imgs.every(i => i.src.startsWith('https://s4.anilist.co/')) };
  });
  check('covers come from AniList', covers.host);
  check(`covers load (${covers.loaded}/${covers.n} on first screen)`, covers.loaded >= covers.n - 1);

  console.log('Status dropdown');
  const getCounts = () => page.$$eval('.count .n', ns => ns.map(x => +x.textContent.replace(/\D/g, '')));
  const order = () => page.$$eval('.card', cs => cs.map(c => c.dataset.k));
  const savedMap = () => page.evaluate(() => JSON.parse(localStorage.getItem('at.statuses.v1') || '{}'));
  const pick = async (k, status) => {
    await page.locator(`.card[data-k="${k}"] .pill`).click();
    await page.click(`#status-menu button[data-status="${status}"]`);
  };
  // A multi-entry franchise a little way down the list.
  const target = await page.evaluate(() => [...document.querySelectorAll('.card')].slice(20)
    .map(c => window.__app.byKey(c.dataset.k)).find(it => it.e.length >= 3).k);
  const targetIdx = (await order()).indexOf(String(target));
  await page.locator(`.card[data-k="${target}"] .pill`).click();
  check('tapping the pill opens the menu', await page.isVisible('#status-menu'));
  check('menu lists the 3 statuses', (await page.$$eval('#status-menu button', b => b.map(x => x.textContent.trim()))).join(',') === 'Watched,In progress,Never seen');
  await page.click('#status-menu button[data-status="watched"]');
  check('choosing closes the menu', !(await page.isVisible('#status-menu')));
  check('card jumps to the Watched section (top) right away', (await order())[0] === String(target), `was #${targetIdx}`);
  check('pill shows the new status', await page.$eval(`.card[data-k="${target}"] .pill`, p => p.dataset.status === 'watched' && p.textContent.trim() === 'Watched'));
  let c = await getCounts();
  check('counts update (1 watched)', c[0] === 1 && c[2] === n - 1, String(c));
  check('toast confirms with Undo', await page.isVisible('#toast .toast-undo') && (await page.textContent('#toast .toast-text')).includes('Watched'));
  check('saved on the device instantly', (await savedMap())[target]?.s === 'watched');

  const second = (await order())[5];
  await pick(second, 'progress');
  check('In progress goes after Watched', (await order()).slice(0, 2).join() === [target, second].join());

  const third = (await order())[8];
  const thirdIdx = 8;
  await pick(third, 'watched');
  await page.click('#toast .toast-undo');
  check('Undo puts the card back', (await order())[thirdIdx] === third && !(third in await savedMap()));

  await page.locator('.cover').nth(4).click();
  check('tapping a card does nothing', !(await page.isVisible('#status-menu')) && !(await page.isVisible('#group-sheet')));

  console.log('Saved on device');
  await page.reload();
  await page.waitForSelector('.card');
  check('statuses survive closing and reopening the app', (await order()).slice(0, 2).join() === [target, second].join());
  c = await getCounts();
  check('counts survive reopening', c[0] === 1 && c[1] === 1 && c[2] === n - 2, String(c));
  await pick(second, 'never');
  check('setting Never seen moves it back into A-Z', (await order()).indexOf(second) > 1);

  // A refresh merged franchises: an old key that is now an entry inside another card still applies.
  const moved = await page.evaluate(() => {
    const g = window.__app.items.find(it => it.e.length >= 2 && it.e.some(e => e.id !== it.k));
    const old = g.e.find(e => e.id !== g.k).id;
    localStorage.setItem('at.statuses.v1', JSON.stringify({ [old]: { s: 'progress', t: 1 } }));
    return { old: String(old), k: String(g.k) };
  });
  await page.reload();
  await page.waitForSelector('.card');
  const afterMove = await savedMap();
  check('old saved keys are mapped onto the current card', (await page.evaluate(k => window.__app.byKey(k).status, moved.k)) === 'progress');
  check('storage is rewritten with the current key', afterMove[moved.k]?.s === 'progress' && !(moved.old in afterMove));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('.card');

  console.log('Long press');
  const multi = await page.evaluate(() => [...document.querySelectorAll('.card')].map(c => window.__app.byKey(c.dataset.k)).find(it => it.e.length >= 3));
  const coverBox = await page.locator(`.card[data-k="${multi.k}"] .cover`).boundingBox();
  const cx = coverBox.x + coverBox.width / 2, cy = coverBox.y + coverBox.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up();
  check('a quick tap does not open the group', !(await page.isVisible('#group-sheet')));
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx, cy + 40, { steps: 4 }); await page.waitForTimeout(600); await page.mouse.up();
  check('dragging (scrolling) cancels the long press', !(await page.isVisible('#group-sheet')));
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
  check('long-press opens the group view', await page.isVisible('#group-sheet'));
  check('group view shows the franchise name', (await page.textContent('#group-sheet .sheet-title')) === multi.t);
  const rows = await page.$$eval('#group-sheet .entry', r => r.map(x => x.querySelector('.entry-title').textContent));
  check(`group view lists every entry (${rows.length}/${multi.e.length})`, rows.length === multi.e.length && multi.e.every(e => rows.includes(e.t)));
  check('entries show format, year and airing status', /^(Series|Movie)( · \d{4})? · (Finished|Airing|Upcoming)$/.test((await page.textContent('#group-sheet .entry-meta')).trim()));
  check('long-press did not change the status', (await page.evaluate(k => window.__app.byKey(k).status, multi.k)) === 'never');
  await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } });
  check('tapping outside closes the group view', !(await page.isVisible('#group-sheet')));

  console.log('Black and white');
  const filterOf = k => page.$eval(`.card[data-k="${k}"] .cover`, el => getComputedStyle(el).filter);
  check('Never seen covers are black and white', (await filterOf((await order())[0])) === 'grayscale(1)');
  await pick(target, 'watched');
  await page.waitForTimeout(450);
  check('Watched covers are in color', (await filterOf(target)) === 'none');
  await pick(second, 'progress');
  await page.waitForTimeout(450);
  check('In progress covers are in color', (await filterOf(second)) === 'none');

  console.log('Backup');
  const dot = () => page.$eval('#backup-btn', b => b.classList.contains('due'));
  check('backup reminder shows after changes when never backed up', await dot());
  await page.click('#backup-btn');
  check('backup sheet says there is no backup yet', (await page.textContent('#backup-last')) === 'No backup yet');
  check('backup button opens export/import', await page.isVisible('#export-btn') && await page.isVisible('#import-btn'));
  check('backup sheet shows what is saved', (await page.textContent('#backup-summary')).startsWith('1 watched · 1 in progress'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-btn')]);
  const backupPath = await download.path();
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
  check('export creates a dated backup file', /^anime-tracker-backup-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()));
  check('exporting clears the reminder', !(await dot()));
  await page.click('#backup-btn');
  check('backup sheet shows the last backup time', (await page.textContent('#backup-last')) === 'Last backup: today');
  await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } });
  await page.evaluate(() => localStorage.setItem('at.lastBackup', String(Date.now() - 15 * 86400000)));
  await pick((await order())[4], 'progress');
  check('reminder comes back after 2 weeks with new changes', await dot());
  await page.click('#toast .toast-undo');
  check('backup file holds the statuses', backup.app === 'anime-tracker' && backup.statuses[target]?.s === 'watched' && backup.statuses[second]?.s === 'progress');

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('.card');
  check('statuses cleared before import', (await getCounts())[0] === 0);
  let dialogText = '';
  page.once('dialog', d => { dialogText = d.message(); d.accept(); });
  await page.click('#backup-btn');
  await page.setInputFiles('#import-file', backupPath);
  await page.waitForFunction(() => document.querySelector('.count .n').textContent === '1');
  check('import asks before replacing', dialogText.startsWith('Restore 2 marked titles'));
  c = await getCounts();
  check('import restores statuses and counts', c[0] === 1 && c[1] === 1, String(c));
  check('import restores order', (await order()).slice(0, 2).join() === [target, second].join());
  check('imported statuses are saved', (await savedMap())[target]?.s === 'watched');

  page.once('dialog', d => { dialogText = d.message(); d.accept(); });
  await page.click('#backup-btn');
  await page.setInputFiles('#import-file', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await page.waitForTimeout(300);
  check('a wrong file is rejected with a message', dialogText.includes('isn’t an Anime Tracker backup') && (await getCounts())[0] === 1);
  await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } }).catch(() => {});

  console.log('Landscape layout');
  const land = await browser.newContext({ ...devices['iPhone 15 landscape'] });
  const lp = await land.newPage();
  await lp.goto(BASE);
  await lp.waitForSelector('.card', { timeout: 15000 });
  const l = await lp.evaluate(measure);
  check(`more columns in landscape (got ${l.cols})`, l.cols >= 6);
  check('landscape: pill labels not clipped', l.pillClipped === 0);
  check('landscape: no sideways scrolling', !l.hOverflow);
  const bar = await lp.evaluate(() => ({ h: document.querySelector('.topbar').offsetHeight, search: document.querySelector('.search').offsetWidth }));
  check(`landscape: top bar is one short row (${bar.h}px)`, bar.h < 70);
  check(`landscape: search box is usable width (${bar.search}px)`, bar.search >= 200);
  await land.close();

  check('no console errors or failed requests', errors.length === 0, errors.slice(0, 5).join(' | '));

  console.log('Offline'); // last, since uncached covers fail while offline
  await ctx.setOffline(true);
  await page.reload();
  check('app and catalog load offline', await page.waitForSelector('.card', { timeout: 8000 }).then(() => true, () => false));
  await ctx.setOffline(false);

} finally {
  await browser.close();
  server.kill();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
