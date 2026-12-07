// Phase 1 automated checks. Run: npm test  (serves the folder locally and drives Chromium at iPhone size)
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

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const browser = await chromium.launch();
try {
  // ---------- static files ----------
  console.log('Static files');
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  check('manifest is standalone', manifest.display === 'standalone');
  check('manifest uses relative start_url', manifest.start_url === './');
  check('manifest icons exist', manifest.icons.every(i => existsSync(join(root, i.src))));
  const { LAYOUTS } = await import(join(root, 'js/layouts.js'));
  check('10 layouts defined', LAYOUTS.length === 10);
  check('every layout has 4+ columns', LAYOUTS.every(l => l.pieces.columns >= 4));
  for (const l of LAYOUTS) {
    check(`icons exist for ${l.id}`, [180, 192, 512].every(s => existsSync(join(root, 'icons', `${l.id}-${s}.png`))));
  }
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  check('service worker caches every layout icon', LAYOUTS.every(l => sw.includes(`'${l.id}'`)));

  // ---------- app ----------
  const ctx = await browser.newContext({ ...devices['iPhone 15'] } /* real 3x scale */);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

  await page.goto(BASE);
  await page.waitForSelector('.card');
  console.log('App shell');
  check('page title', (await page.title()) === 'Anime Tracker');
  check('apple-mobile-web-app-capable meta', await page.$('meta[name="apple-mobile-web-app-capable"][content="yes"]') !== null);
  check('viewport-fit=cover for the notch', (await page.getAttribute('meta[name="viewport"]', 'content')).includes('viewport-fit=cover'));
  const swOk = await page.evaluate(async () => !!(await navigator.serviceWorker.ready.then(r => r.active)));
  check('service worker registers and activates', swOk);

  const counts = await page.evaluate(() => [...document.querySelectorAll('.count .n')].map(n => +n.textContent));
  const nCards = await page.$$eval('.card', els => els.length);
  check('counts add up to card total', counts.reduce((a, b) => a + b, 0) === nCards, `${counts} vs ${nCards}`);

  const order = await page.$$eval('.card .pill', ps => ps.map(p => p.dataset.status));
  const rank = { watched: 0, progress: 1, never: 2 };
  check('default sort is Watched > In progress > Never seen', order.every((s, i) => i === 0 || rank[order[i - 1]] <= rank[s]));
  const watchedTitles = await page.$$eval('.card', cs => cs.filter(c => c.querySelector('.pill').dataset.status === 'watched').map(c => c.querySelector('.card-title').textContent));
  check('A-Z within a status group', watchedTitles.join('|') === [...watchedTitles].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).join('|'));

  // ---------- every layout ----------
  for (const l of LAYOUTS) {
    console.log(`Layout: ${l.name}`);
    await page.evaluate(id => { window.__app.applyLayout(id); window.scrollTo(0, 0); }, l.id);
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.card')];
      const firstTop = cards[0].getBoundingClientRect().top;
      const cols = cards.filter(c => Math.abs(c.getBoundingClientRect().top - firstTop) < 4).length;
      const vw = document.documentElement.clientWidth;
      const pillClipped = cards.filter(c => { const l = c.querySelector('.pill-label'); return l.scrollWidth > l.clientWidth + 1; }).length;
      const pillOverflow = cards.filter(c => { const p = c.querySelector('.pill').getBoundingClientRect(), r = c.getBoundingClientRect(); return p.left < r.left - 1 || p.right > r.right + 1; }).length;
      const orderOk = cards.every(c => { const [t, cv, p] = ['.card-title', '.cover', '.pill'].map(s => c.querySelector(s).getBoundingClientRect()); return t.top < cv.top && cv.bottom <= p.top + 1; });
      const long = cards.find(c => c.querySelector('.card-title').textContent.startsWith('The Quiet Blade'));
      const t = long.querySelector('.card-title'), cs = getComputedStyle(t);
      const truncated = (t.scrollWidth > t.clientWidth + 1 && cs.textOverflow === 'ellipsis') || (t.scrollHeight > t.clientHeight + 1 && cs.webkitLineClamp !== 'none');
      const pill = cards[0].querySelector('.pill');
      return {
        cols, pillClipped, pillOverflow, orderOk, truncated,
        hOverflow: document.documentElement.scrollWidth > vw,
        pillRadius: parseFloat(getComputedStyle(pill).borderTopLeftRadius),
        pillH: pill.getBoundingClientRect().height,
        chevron: !!pill.querySelector('.chev'),
        icon: document.getElementById('touch-icon').getAttribute('href'),
        saved: localStorage.getItem('at.layout'),
      };
    });
    check(`${l.id}: ${l.pieces.columns}+ columns rendered (got ${m.cols})`, m.cols >= 4 && m.cols === l.pieces.columns);
    check(`${l.id}: title above cover above pill`, m.orderOk);
    check(`${l.id}: long names cut with ellipsis`, m.truncated);
    check(`${l.id}: pill labels not clipped`, m.pillClipped === 0, `${m.pillClipped} clipped`);
    check(`${l.id}: pill stays inside card`, m.pillOverflow === 0);
    check(`${l.id}: pill is a rounded rectangle with a dropdown arrow`, m.pillRadius > 0 && m.pillRadius < m.pillH / 2 && m.chevron);
    check(`${l.id}: no sideways scrolling`, !m.hOverflow);
    check(`${l.id}: home-screen icon follows layout`, m.icon === `icons/${l.id}-180.png`);
    check(`${l.id}: choice saved on device`, m.saved === l.id);
  }

  // ---------- status dropdown ----------
  console.log('Status dropdown');
  await page.evaluate(() => { window.__app.applyLayout('midnight'); window.scrollTo(0, 0); });
  const neverPill = page.locator('.pill[data-status="never"]').first();
  const cardId = await neverPill.evaluate(p => p.closest('.card').dataset.id);
  const before = await page.evaluate(() => [...document.querySelectorAll('.count .n')].map(n => +n.textContent));
  await neverPill.click();
  check('tapping the pill opens the menu', await page.isVisible('#status-menu'));
  check('menu lists 3 statuses', (await page.$$eval('#status-menu button', b => b.map(x => x.textContent.trim()))).join(',') === 'Watched,In progress,Never seen');
  const inView = await page.evaluate(() => { const r = document.getElementById('status-menu').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  check('menu fits on screen', inView);
  await page.click('#status-menu button[data-status="watched"]');
  check('choosing closes the menu', !(await page.isVisible('#status-menu')));
  check('pill updates instantly', await page.$eval(`.card[data-id="${cardId}"] .pill`, p => p.dataset.status === 'watched' && p.textContent.trim() === 'Watched'));
  const after = await page.evaluate(() => [...document.querySelectorAll('.count .n')].map(n => +n.textContent));
  check('counts update (watched +1, never -1)', after[0] === before[0] + 1 && after[2] === before[2] - 1, `${before} -> ${after}`);
  await page.locator('.pill').nth(3).click();
  await page.mouse.click(200, 400);
  check('tapping outside closes the menu', !(await page.isVisible('#status-menu')));
  await page.locator('.cover').first().click();
  check('tapping a card does nothing', !(await page.isVisible('#status-menu')));

  // ---------- switcher ----------
  console.log('Layout switcher');
  await page.click('#switcher-fab');
  check('switcher sheet opens', await page.isVisible('#sheet'));
  check('switcher lists 10 layouts with icons', await page.$$eval('.layout-list li img', i => i.length) === 10);
  await page.click('.layout-list li[data-id="neon"] button');
  check('picking a layout closes the sheet and applies it', !(await page.isVisible('#sheet')) && await page.evaluate(() => document.documentElement.dataset.layout) === 'neon');
  await page.reload();
  await page.waitForSelector('.card');
  check('layout choice survives reload', await page.evaluate(() => document.documentElement.dataset.layout) === 'neon');

  // ---------- offline ----------
  console.log('Offline');
  await ctx.setOffline(true);
  await page.reload();
  check('app loads offline from cache', await page.waitForSelector('.card', { timeout: 5000 }).then(() => true, () => false));
  await ctx.setOffline(false);

  check('no console errors or failed requests', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
