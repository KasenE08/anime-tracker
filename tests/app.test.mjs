// App checks: serves the folder locally and drives Chromium at iPhone 15 size (3x scale).
// Run: npm test
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, mkdtempSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  check('app turns sideways (manifest not locked to portrait)', !manifest.orientation || manifest.orientation === 'any');
  const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
  const splash = [...indexHtml.matchAll(/<link rel="apple-touch-startup-image" href="([^"]+)" media="([^"]+)"/g)];
  check(`launch screens for ${splash.length / 2} iPhone sizes, portrait and landscape`, splash.length >= 20);
  check('every launch screen file exists', splash.every(m => existsSync(join(root, m[1]))));
  check('iPhone 15 has a launch screen', splash.some(m => m[2].includes('device-width: 393px') && m[2].includes('portrait')));
  check('icon files exist (180, 192, 512)', ['180', '192', '512'].every(n => existsSync(join(root, `icons/app-${n}.png`))));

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
  check('home-screen icon is the final icon', (await page.getAttribute('link[rel="apple-touch-icon"]', 'href')) === 'icons/app-180.png');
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

  console.log('Search');
  const total = catalog.groups.length;
  const viewKeys = () => page.evaluate(() => window.__app.view.map(i => String(i.k)));
  const viewTitles = () => page.evaluate(() => window.__app.view.map(i => i.t));
  const search = async q => { await page.fill('#search-input', q); await page.waitForTimeout(350); };
  await search('boruto');
  check('"boruto" finds the Naruto card', (await viewKeys()).includes('20'));
  check('results line shows "N of total"', await page.isVisible('#results') && (await page.textContent('#results-n')).endsWith(`of ${total.toLocaleString()}`));
  check('only matching cards are on screen', (await page.$$('.card')).length === (await viewKeys()).length);
  await search('pokemon');
  check('"pokemon" finds Pokémon (accents ignored)', (await viewTitles()).some(t => /Pokémon/.test(t)));
  await search('kaguya sama');
  const kaguya = await viewTitles();
  check('"kaguya sama" finds Kaguya-sama (punctuation ignored)', kaguya.some(t => t.startsWith('Kaguya-sama')), kaguya.join());
  await search('KAGUYASAMA');
  check('case and spaces ignored ("KAGUYASAMA")', (await viewTitles()).some(t => t.startsWith('Kaguya-sama')));
  await search('shingeki no kyojin');
  check('romaji titles match ("shingeki no kyojin" → Attack on Titan)', (await viewKeys()).includes('16498'));
  await search('zzqxv nothing');
  check('no matches shows a message', await page.isVisible('#empty') && (await page.$$('.card')).length === 0);
  await page.click('#results-reset');
  await page.waitForTimeout(100);
  check('Reset clears the search and shows everything', (await page.inputValue('#search-input')) === '' && !(await page.isVisible('#results')) && (await viewKeys()).length === total);

  console.log('Sort');
  const sortBy = async id => { await page.click('#sort-btn'); await page.click(`#sort-list [data-sort="${id}"]`); await page.waitForTimeout(100); };
  await page.click('#sort-btn');
  const opts = await page.$$eval('#sort-list .option-label', o => o.map(x => x.textContent));
  check('sort menu has the 8 options', opts.join(',') === 'Status,A–Z,Z–A,Newest,Oldest,Popularity,AniList score,Recently changed', opts.join(','));
  check('Status is the default', await page.$eval('#sort-list [aria-checked="true"]', b => b.dataset.sort) === 'status');
  await page.click('#sheet-backdrop', { position: { x: 20, y: 20 } });
  const field = f => page.evaluate(f => window.__app.view.map(i => i[f] ?? null), f);
  const sortedBy = (arr, dir) => arr.every((x, i) => i === 0 || x === null || (arr[i - 1] !== null && (dir > 0 ? arr[i - 1] <= x : arr[i - 1] >= x)));
  const nullsLast = arr => { const i = arr.indexOf(null); return i < 0 || arr.slice(i).every(x => x === null); };
  const coll = new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
  await sortBy('az');
  let ts = await field('t');
  check('A–Z', ts.every((t, i) => i === 0 || coll.compare(ts[i - 1], t) <= 0));
  check('sort button shows it is changed', await page.$eval('#sort-btn', b => b.classList.contains('active')));
  await sortBy('za');
  ts = await field('t');
  check('Z–A', ts.every((t, i) => i === 0 || coll.compare(ts[i - 1], t) >= 0));
  await sortBy('newest');
  let v = await field('y');
  check('Newest (by first release, undated last)', sortedBy(v, -1) && nullsLast(v));
  await sortBy('oldest');
  v = await field('y');
  check('Oldest (first release first)', sortedBy(v, 1) && nullsLast(v) && v[0] === Math.min(...catalog.groups.map(g => g.y).filter(Boolean)));
  await sortBy('popular');
  v = await field('p');
  check('Popularity', sortedBy(v, -1) && v[0] === Math.max(...catalog.groups.map(g => g.p)));
  await sortBy('score');
  v = await field('s');
  check('AniList score (unscored last)', sortedBy(v, -1) && nullsLast(v));
  await sortBy('recent');
  const recentPick = (await order())[30];
  await pick(recentPick, 'watched');
  check('Recently changed puts the card you just changed first', (await order())[0] === recentPick);
  await page.click('#toast .toast-undo');
  check('Undo puts it back', (await order())[0] !== recentPick);
  await page.reload();
  await page.waitForSelector('.card');
  check('sort choice is remembered after reopening', await page.evaluate(() => window.__app.ui.sort) === 'recent');
  await sortBy('status');
  check('back to Status sort: Watched first', (await order())[0] === String(target) && !(await page.$eval('#sort-btn', b => b.classList.contains('active'))));

  console.log('Filter');
  const chip = (g, val) => page.click(`#filter-body .chip[data-group="${g}"][data-value="${val}"]`);
  const shownN = async () => (await viewKeys()).length;
  const expectN = fn => catalog.groups.filter(fn).length;
  const yearsOf = g => g.e.map(e => e.y).filter(Boolean);
  await page.click('#filter-btn');
  check('filter sheet has Status, Type, Airing, Year, Genre', (await page.$$eval('.filter-section h3', h => h.map(x => x.firstChild.textContent.trim()))).join() === 'Status,Type,Airing,Year,Genre');
  check(`all ${catalog.genres.length} genres offered`, (await page.$$('#filter-body .chip[data-group="genre"]')).length === catalog.genres.length);
  await chip('status', 'watched');
  check('Status: Watched shows only watched', (await viewKeys()).join() === String(target));
  check('filter button shows how many filters are on', await page.$eval('#filter-btn', b => b.dataset.count) === '1');
  await chip('status', 'watched');
  await chip('status', 'never');
  check('Status: Never seen', (await shownN()) === total - 2);
  await page.click('#filter-apply');
  const leaving = (await order())[3];
  await pick(leaving, 'watched');
  check('marking a card leaves a Never-seen-only list', !(await order()).includes(leaving) && (await shownN()) === total - 3);
  await page.click('#toast .toast-undo');
  check('Undo brings it back', (await order()).includes(leaving));
  await page.click('#filter-btn');
  await page.click('#filter-clear');
  await chip('format', 'M');
  check('Type: Movie', (await shownN()) === expectN(g => g.f.includes('M')));
  await chip('format', 'M');
  await chip('airing', 'U');
  check('Airing: Upcoming', (await shownN()) === expectN(g => g.a === 'U'));
  await chip('airing', 'A');
  check('Airing: Upcoming or Airing (either counts)', (await shownN()) === expectN(g => g.a === 'U' || g.a === 'A'));
  await page.click('#filter-clear');
  await chip('decade', '1990');
  check('Year: 1990s', (await shownN()) === expectN(g => yearsOf(g).some(y => y >= 1990 && y < 2000)));
  await page.selectOption('#year-select', '2002');
  await page.waitForTimeout(100);
  check('Exact year 2002 (replaces the decade)', (await shownN()) === expectN(g => yearsOf(g).includes(2002)) && (await page.$$('#filter-body .chip[aria-pressed="true"]')).length === 0);
  await page.selectOption('#year-select', '');
  const action = catalog.genres.indexOf('Action'), romance = catalog.genres.indexOf('Romance');
  await chip('genre', action);
  await chip('genre', romance);
  const ar = expectN(g => g.g.includes(action) && g.g.includes(romance));
  check('Genres: Action + Romance must both match', (await shownN()) === ar && ar < expectN(g => g.g.includes(action)));
  check('"Show N titles" button matches', (await page.textContent('#filter-apply')) === `Show ${ar.toLocaleString()} titles`);
  check('results line shows while filtering', await page.isVisible('#results') && (await page.textContent('#results-n')) === `${ar.toLocaleString()} of ${total.toLocaleString()}`);
  await page.click('#filter-apply');
  await search('love');
  const both = await page.evaluate(() => window.__app.view.every(i => i.q.includes('love')));
  check('search and filters work together', both && (await shownN()) > 0 && (await shownN()) < ar);
  await page.click('#results-reset');
  await page.waitForTimeout(100);
  check('Reset clears search and filters', (await shownN()) === total && await page.$eval('#filter-btn', b => !b.classList.contains('active')));
  await page.click('#filter-btn');
  await chip('airing', 'A');
  await page.click('#filter-apply');
  await page.reload();
  await page.waitForSelector('.card');
  check('filters reset when the app is reopened', (await shownN()) === total);
  check('no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

  console.log('Section headers');
  const dividers = () => page.$$eval('#grid .divider', ds => ds.map(d => `${d.dataset.status}:${d.querySelector('.divider-n').textContent}`));
  await page.evaluate(() => scrollTo(0, 0));
  c = await getCounts();
  check('Status sort shows a header per section with its count', (await dividers()).join() === `watched:${c[0]},progress:${c[1]},never:${c[2].toLocaleString()}`, (await dividers()).join());
  check('first header sits above the first card', await page.evaluate(() => document.querySelector('#grid').firstElementChild.classList.contains('divider')));
  check('each header is right before the first card of its section', await page.evaluate(() =>
    [...document.querySelectorAll('#grid .divider')].every(d => d.nextElementSibling.dataset.status === d.dataset.status &&
      (!d.previousElementSibling || d.previousElementSibling.dataset.status !== d.dataset.status))));
  const hdrPick = (await order())[10];
  await pick(hdrPick, 'progress');
  c = await getCounts();
  check('header counts update when a status changes', (await dividers()).join() === `watched:${c[0]},progress:${c[1]},never:${c[2].toLocaleString()}`);
  check('the changed card lands under the right header', await page.evaluate(k => {
    const el = document.querySelector(`.card[data-k="${k}"]`);
    let p = el.previousElementSibling; while (p && !p.classList.contains('divider')) p = p.previousElementSibling;
    return p?.dataset.status === 'progress';
  }, hdrPick));
  await page.click('#toast .toast-undo');
  await sortBy('az');
  check('no headers in other sorts', (await dividers()).length === 0);
  await sortBy('status');
  check('cards still line up in columns with headers', await page.evaluate(() => {
    const cs = [...document.querySelectorAll('.card')].slice(0, 8).map(c => c.getBoundingClientRect().left);
    return new Set(cs.map(Math.round)).size <= 4;
  }));

  console.log('Back to top');
  await page.evaluate(() => { for (let i = 0; i < 3; i++) window.__app.renderMore(); scrollTo(0, 6000); });
  await page.waitForTimeout(200);
  await page.click('.brand h1');
  await page.waitForFunction(() => scrollY === 0, null, { timeout: 3000 }).catch(() => {});
  check('tapping the top bar scrolls back to the top', await page.evaluate(() => scrollY === 0));
  await page.evaluate(() => scrollTo(0, 3000));
  await page.click('#search-input');
  await page.waitForTimeout(300);
  check('tapping the search box does not scroll', await page.evaluate(() => scrollY > 2000));
  await page.locator('#search-input').blur();
  await page.evaluate(() => scrollTo(0, 0));

  console.log('Update banner');
  if (!process.env.BASE_URL) {
    // Serve a copy of the app, open it, then publish a "new version" of the copy.
    const tmp = mkdtempSync(join(tmpdir(), 'at-update-'));
    for (const f of ['index.html', 'sw.js', 'manifest.webmanifest']) cpSync(join(root, f), join(tmp, f));
    for (const d of ['css', 'js', 'icons']) cpSync(join(root, d), join(tmp, d), { recursive: true });
    mkdirSync(join(tmp, 'data'));
    cpSync(join(root, 'data/catalog.json'), join(tmp, 'data/catalog.json'));
    const upServer = spawn('python3', ['-m', 'http.server', '8768', '--bind', '127.0.0.1'], { cwd: tmp, stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 800));
    const uctx = await browser.newContext({ ...devices['iPhone 15'] });
    const up = await uctx.newPage();
    await up.goto('http://127.0.0.1:8768/');
    await up.waitForSelector('.card');
    await up.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 });
    check('no update bar on a normal start', !(await up.isVisible('#update-bar')));
    writeFileSync(join(tmp, 'sw.js'), readFileSync(join(tmp, 'sw.js'), 'utf8').replace(/const VERSION = '[^']+'/, "const VERSION = 'update-test'"));
    await up.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    const barShown = await up.waitForSelector('#update-bar:not([hidden])', { timeout: 10000 }).then(() => true, () => false);
    check('a new version shows "New version available · Reload"', barShown && (await up.textContent('#update-bar')).includes('New version available'));
    await Promise.all([up.waitForNavigation(), up.click('#update-reload')]);
    await up.waitForSelector('.card');
    check('Reload switches to the new version', await up.evaluate(async () => (await caches.keys()).includes('anime-tracker-update-test')) && !(await up.isVisible('#update-bar')));
    await uctx.close();
    upServer.kill();
    rmSync(tmp, { recursive: true, force: true });
  } else {
    check('update bar is on the page (full update test runs locally)', (await page.$('#update-bar')) !== null);
  }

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
