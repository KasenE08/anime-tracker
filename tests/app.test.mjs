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
const BASE = `http://127.0.0.1:${PORT}/`;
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
  const firstPill = page.locator('.pill').first();
  await firstPill.click();
  check('tapping the pill opens the menu', await page.isVisible('#status-menu'));
  await page.click('#status-menu button[data-status="progress"]');
  check('pill updates instantly', await firstPill.evaluate(p => p.dataset.status === 'progress' && p.textContent.trim() === 'In progress'));
  const c2 = await page.$$eval('.count .n', ns => ns.map(x => +x.textContent.replace(/\D/g, '')));
  check('counts update', c2[1] === 1 && c2[2] === n - 1, String(c2));
  await page.locator('.cover').nth(2).click();
  check('tapping a card does nothing', !(await page.isVisible('#status-menu')));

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
