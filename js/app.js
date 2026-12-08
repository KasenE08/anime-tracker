// Anime Tracker app.
import * as store from './store.js';

const STATUSES = [
  { id: 'watched', label: 'Watched' },
  { id: 'progress', label: 'In progress' },
  { id: 'never', label: 'Never seen' },
];
const STATUS_RANK = { watched: 0, progress: 1, never: 2 };
const LABEL = Object.fromEntries(STATUSES.map(s => [s.id, s.label]));
const AIRING = { F: 'Finished', A: 'Airing', U: 'Upcoming' };
const FORMAT = { T: 'Series', M: 'Movie' };
const CHEVRON = '<svg class="chev" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>';
const BATCH = 120;        // cards added per scroll step
const LONG_PRESS_MS = 450;

const $ = sel => document.querySelector(sel);
const grid = $('#grid');
const menu = $('#status-menu');

let catalog = null;
let items = [];           // one per franchise group: catalog fields + status + changedAt
let byKey = new Map();
let orphans = {};         // saved statuses for franchises not in the current catalog (kept, not shown)
let view = [];            // items in display order
let shown = 0;            // how many of `view` are in the DOM

// ---------- data ----------
async function loadCatalog() {
  const res = await fetch('data/catalog.json');
  if (!res.ok) throw new Error(`catalog ${res.status}`);
  catalog = await res.json();
  items = catalog.groups.map(g => ({ ...g, status: 'never', changedAt: 0 }));
  items.forEach(indexItem);
  byKey = new Map(items.map(it => [String(it.k), it]));
}

function applySaved() {
  const groupOfEntry = new Map();
  for (const it of items) for (const e of it.e) groupOfEntry.set(String(e.id), String(it.k));
  const saved = store.loadSaved();
  const { statuses, changed } = store.resolve(saved, byKey, groupOfEntry);
  orphans = {};
  for (const [k, v] of Object.entries(saved)) if (!byKey.has(k) && !groupOfEntry.has(k)) orphans[k] = v;
  for (const [k, v] of statuses) {
    const it = byKey.get(k);
    it.status = v.s;
    it.changedAt = v.t;
  }
  if (changed) persist(); // rewrite keys that moved after a catalog refresh
}

function persist() {
  const out = { ...orphans };
  for (const it of items) if (it.changedAt) out[it.k] = { s: it.status, t: it.changedAt };
  store.save(out);
}

const coverUrl = path => (!path ? '' : path.startsWith('http') ? path : catalog.coverBase + path);

// ---------- ordering ----------
// A-Z ignores leading punctuation, so ".hack//SIGN" sorts under H and '"Parade" de Satie' under P.
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
const az = (a, b) => collator.compare(a.t, b.t) || a.k - b.k;
const byStatus = (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || az(a, b);
const desc = (x, y) => (y ?? -Infinity) - (x ?? -Infinity); // bigger first, missing values last
const asc = (x, y) => (x ?? Infinity) - (y ?? Infinity);    // smaller first, missing values last

const SORTS = [
  { id: 'status', label: 'Status', hint: 'Watched, then In progress, then Never seen', cmp: byStatus },
  { id: 'az', label: 'A–Z', cmp: az },
  { id: 'za', label: 'Z–A', cmp: (a, b) => az(b, a) },
  { id: 'newest', label: 'Newest', hint: 'By first release, newest first', cmp: (a, b) => desc(a.y, b.y) || az(a, b) },
  { id: 'oldest', label: 'Oldest', hint: 'By first release, oldest first', cmp: (a, b) => asc(a.y, b.y) || az(a, b) },
  { id: 'popular', label: 'Popularity', hint: 'Most AniList members first', cmp: (a, b) => desc(a.p, b.p) || az(a, b) },
  { id: 'score', label: 'AniList score', hint: 'Highest rated first', cmp: (a, b) => desc(a.s, b.s) || az(a, b) },
  { id: 'recent', label: 'Recently changed', hint: 'Last status you changed first', cmp: (a, b) => desc(a.changedAt || null, b.changedAt || null) || byStatus(a, b) },
];
const SORT_BY_ID = Object.fromEntries(SORTS.map(s => [s.id, s]));

// ---------- search + filters ----------
// Lowercase, no accents, punctuation turned into spaces: "Pokémon" -> "pokemon", "Kaguya-sama" -> "kaguya sama".
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// What is on screen: sort (remembered), search text and filters (reset when the app is reopened).
const ui = {
  sort: SORT_BY_ID[store.getSort()] ? store.getSort() : 'status',
  q: '',
  filters: { status: new Set(), format: new Set(), airing: new Set(), decade: new Set(), genre: new Set(), year: null },
};
let compare = SORT_BY_ID[ui.sort].cmp;

const decadeOf = y => (y < 1960 ? 1950 : Math.floor(y / 10) * 10); // everything before 1960 is one bucket
const decadeLabel = d => (d === 1950 ? 'Before 1960' : `${d}s`);

// Precomputed per card: search text over every title inside it, and the years it has releases in.
function indexItem(it) {
  const titles = new Set();
  for (const s of [it.t, it.r, ...it.e.flatMap(e => [e.t, e.r])]) { const n = norm(s); if (n) titles.add(n); }
  it.q = [...titles].join(' | ');
  it.qc = it.q.replace(/ /g, '');
  const years = it.e.map(e => e.y).filter(Boolean);
  it.years = new Set(years);
  it.decades = new Set(years.map(decadeOf));
}

const filterCount = () => {
  const f = ui.filters;
  return f.status.size + f.format.size + f.airing.size + f.decade.size + f.genre.size + (f.year ? 1 : 0);
};
const isFiltered = () => Boolean(ui.q) || filterCount() > 0;

function matches(it) {
  const f = ui.filters;
  if (f.status.size && !f.status.has(it.status)) return false;
  if (f.format.size && ![...f.format].some(x => it.f.includes(x))) return false;
  if (f.airing.size && !f.airing.has(it.a)) return false;
  if (f.year && !it.years.has(f.year)) return false;
  if (f.decade.size && ![...f.decade].some(d => it.decades.has(d))) return false;
  for (const g of f.genre) if (!it.g.includes(g)) return false; // every chosen genre must match
  if (ui.q) {
    const words = norm(ui.q).split(' ').filter(Boolean);
    const compact = words.join('');
    if (words.length && !words.every(w => it.q.includes(w)) && !it.qc.includes(compact)) return false;
  }
  return true;
}

// ---------- rendering ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cardHtml(item) {
  const t = escapeHtml(item.t);
  const src = coverUrl(item.c);
  const bg = item.o ? ` style="background:${escapeHtml(item.o)}"` : '';
  const img = src
    ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous">`
    : `<span class="no-cover">${t}</span>`;
  return `<article class="card" data-k="${item.k}" data-status="${item.status}">
    <h3 class="card-title" title="${t}">${t}</h3>
    <div class="cover"${bg}>${img}</div>
    <button class="pill" type="button" data-status="${item.status}" aria-haspopup="menu">
      <span class="pill-label">${LABEL[item.status]}</span>${CHEVRON}
    </button>
  </article>`;
}

const cardEl = item => cardHtmlToEl(cardHtml(item));
function cardHtmlToEl(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}

function render() {
  view = items.filter(matches).sort(compare);
  shown = 0;
  grid.innerHTML = '';
  renderMore();
  updateCounts();
  updateResults();
}

// "123 of 7,846 · Reset" line while searching or filtering, and a message when nothing matches.
function updateResults() {
  const on = isFiltered();
  $('#results').hidden = !on;
  $('#results-n').textContent = `${view.length.toLocaleString()} of ${items.length.toLocaleString()}`;
  $('#empty').hidden = view.length > 0;
  $('#sort-btn').classList.toggle('active', ui.sort !== 'status');
  const n = filterCount();
  const fb = $('#filter-btn');
  fb.classList.toggle('active', n > 0);
  fb.dataset.count = n || '';
}

function renderMore() {
  if (shown >= view.length) return;
  const next = view.slice(shown, shown + BATCH);
  grid.insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
  shown += next.length;
  updateDividers();
}

// Section headers ("Watched · 4") between the status groups when sorted by Status.
// Cards in the grid are always view[0..shown), in order, so the i-th card is view[i].
function updateDividers() {
  for (const d of grid.querySelectorAll('.divider')) d.remove();
  if (ui.sort !== 'status' || !shown) return;
  const cards = grid.querySelectorAll('.card');
  const counts = { watched: 0, progress: 0, never: 0 };
  for (const it of view) counts[it.status]++;
  let prev = null;
  for (let i = 0; i < shown; i++) {
    const s = view[i].status;
    if (s === prev) continue;
    prev = s;
    const d = document.createElement('h2');
    d.className = 'divider';
    d.dataset.status = s;
    d.innerHTML = `<span class="dot"></span>${LABEL[s]}<span class="divider-n">${counts[s].toLocaleString()}</span>`;
    grid.insertBefore(d, cards[i]);
  }
}

// Move one card to its new place in the order (the "jump to its section" behaviour).
// The existing card element is moved, so its cover doesn't have to load again.
// With a filter on (say "Never seen"), a card that no longer matches leaves the screen; Undo brings it back.
function reposition(item) {
  const at = view.indexOf(item);
  if (at >= 0) view.splice(at, 1);
  let el = grid.querySelector(`.card[data-k="${item.k}"]`);
  if (el) { el.remove(); shown--; }
  if (!matches(item)) { updateDividers(); return updateResults(); }
  let lo = 0, hi = view.length; // binary search for the insertion point
  while (lo < hi) { const mid = (lo + hi) >> 1; if (compare(view[mid], item) < 0) lo = mid + 1; else hi = mid; }
  view.splice(lo, 0, item);
  updateResults();
  if (lo > shown) return updateDividers(); // lands below the rendered part of the list; it appears when you scroll there
  if (el) {
    const pill = el.querySelector('.pill');
    pill.dataset.status = item.status;
    el.dataset.status = item.status;
    pill.querySelector('.pill-label').textContent = LABEL[item.status];
    el.classList.remove('moved');
    void el.offsetWidth; // restart the highlight animation
  } else {
    el = cardEl(item);
  }
  grid.insertBefore(el, grid.querySelectorAll('.card')[lo] || null);
  shown++;
  el.classList.add('moved');
  updateDividers();
}

// Add more cards as you get near the bottom.
const io = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting)) renderMore();
}, { rootMargin: '1500px 0px' });

// Fade covers in once loaded; if one fails, show the title instead.
grid.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('loaded'); }, true);
grid.addEventListener('error', e => {
  if (e.target.tagName !== 'IMG') return;
  const card = e.target.closest('.card');
  e.target.replaceWith(Object.assign(document.createElement('span'), { className: 'no-cover', textContent: card.querySelector('.card-title').textContent }));
}, true);

// Red dot on the backup button when a backup is due.
function updateBackupReminder() {
  $('#backup-btn').classList.toggle('due', store.backupDue(items));
}

function updateCounts() {
  const counts = store.countStatuses(items);
  for (const s of STATUSES) document.querySelector(`.count[data-status="${s.id}"] .n`).textContent = counts[s.id].toLocaleString();
  $('#total').textContent = `${items.length.toLocaleString()} titles`;
  updateBackupReminder();
}

// ---------- changing a status ----------
function setStatus(item, status, { toast = true } = {}) {
  if (item.status === status) return;
  const before = { status: item.status, changedAt: item.changedAt };
  item.status = status;
  item.changedAt = Date.now();
  persist();
  updateCounts();
  reposition(item);
  if (toast) showToast(`“${item.t}” → ${LABEL[status]}`, () => {
    item.status = before.status;
    item.changedAt = before.changedAt;
    persist();
    updateCounts();
    reposition(item);
  });
}

// ---------- toast with undo ----------
let toastTimer = 0;
function showToast(text, undo) {
  const el = $('#toast');
  el.querySelector('.toast-text').textContent = text;
  const btn = el.querySelector('.toast-undo');
  btn.hidden = !undo;
  btn.onclick = () => { undo?.(); hideToast(); };
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth; // restart the animation
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 4000);
}
function hideToast() { $('#toast').hidden = true; }

// ---------- status dropdown ----------
let openPill = null;
let openScrollY = 0;

function openMenu(pill) {
  const item = byKey.get(pill.closest('.card').dataset.k);
  openPill = pill;
  menu.innerHTML = STATUSES.map(s =>
    `<button type="button" role="menuitemradio" data-status="${s.id}" aria-checked="${s.id === item.status}">
      <span class="pill-dot"></span>${s.label}
      <svg class="check" viewBox="0 0 12 10" aria-hidden="true"><path d="M1 5l3.5 3.5L11 1"/></svg>
    </button>`).join('');
  menu.hidden = false;

  // Position under the pill, flipping above if it would run off the bottom, clamped to the screen edges.
  const r = pill.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - mw / 2), vw - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > vh - 8) top = r.top - mh - 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  pill.classList.add('open');
  openScrollY = window.scrollY;
}

function closeMenu() {
  menu.hidden = true;
  openPill?.classList.remove('open');
  openPill = null;
}

grid.addEventListener('click', e => {
  const pill = e.target.closest('.pill');
  if (!pill) return; // Tapping a card does nothing.
  if (openPill === pill) return closeMenu();
  closeMenu();
  openMenu(pill);
});

menu.addEventListener('click', e => {
  const opt = e.target.closest('button[data-status]');
  if (!opt || !openPill) return;
  const item = byKey.get(openPill.closest('.card').dataset.k);
  closeMenu();
  setStatus(item, opt.dataset.status);
});

document.addEventListener('pointerdown', e => {
  if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('.pill')) closeMenu();
});
// Close when the page is actually scrolled (ignore tiny scroll events from the tap itself).
window.addEventListener('scroll', () => {
  if (openPill && Math.abs(window.scrollY - openScrollY) > 12) closeMenu();
}, { passive: true });
window.addEventListener('resize', closeMenu);

// ---------- long press: everything inside a group ----------
let pressTimer = 0, pressStart = null, longPressHeld = false, swallowUntil = 0;

// Lifting the finger after a long-press must not count as a tap (on the card, or on the sheet that opened under it).
window.addEventListener('pointerup', () => { if (longPressHeld) { longPressHeld = false; swallowUntil = Date.now() + 350; } }, true);
document.addEventListener('click', e => { if (Date.now() < swallowUntil) { swallowUntil = 0; e.stopPropagation(); e.preventDefault(); } }, true);

grid.addEventListener('pointerdown', e => {
  const card = e.target.closest('.card');
  if (!card || e.target.closest('.pill') || e.button > 0) return;
  pressStart = { x: e.clientX, y: e.clientY, card };
  card.classList.add('pressing');
  pressTimer = setTimeout(() => {
    card.classList.remove('pressing');
    longPressHeld = true;
    openGroup(byKey.get(card.dataset.k));
    pressStart = null;
  }, LONG_PRESS_MS);
});
const cancelPress = () => {
  clearTimeout(pressTimer);
  pressStart?.card.classList.remove('pressing');
  pressStart = null;
};
grid.addEventListener('pointermove', e => {
  if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 10) cancelPress();
});
grid.addEventListener('pointerup', cancelPress);
grid.addEventListener('pointercancel', cancelPress);
window.addEventListener('scroll', cancelPress, { passive: true });
grid.addEventListener('contextmenu', e => { if (e.target.closest('.card')) e.preventDefault(); });

function openGroup(item) {
  closeMenu();
  const entries = [...item.e].sort((a, b) => (a.y || 9999) - (b.y || 9999) || a.id - b.id);
  const sheet = $('#group-sheet');
  sheet.querySelector('.sheet-title').textContent = item.t;
  const series = entries.filter(e => e.f === 'T').length, movies = entries.length - series;
  sheet.querySelector('.sheet-sub').textContent = [
    series && `${series} series`, movies && `${movies} movie${movies > 1 ? 's' : ''}`, AIRING[item.a],
  ].filter(Boolean).join(' · ');
  sheet.querySelector('.entry-list').innerHTML = entries.map(e => {
    const src = coverUrl(e.c);
    const alt = e.r && e.r !== e.t ? `<span class="entry-alt">${escapeHtml(e.r)}</span>` : '';
    return `<li class="entry">
      <div class="entry-cover">${src ? `<img src="${escapeHtml(src)}" alt="" decoding="async" crossorigin="anonymous">` : ''}</div>
      <div class="entry-text">
        <span class="entry-title">${escapeHtml(e.t)}</span>${alt}
        <span class="entry-meta">${FORMAT[e.f]}${e.y ? ` · ${e.y}` : ''} · <b class="air-${e.a}">${AIRING[e.a]}</b></span>
      </div>
    </li>`;
  }).join('');
  openSheet('group-sheet');
}

// ---------- sheets ----------
function openSheet(id) {
  hideToast();
  $('#sheet-backdrop').hidden = false;
  const s = document.getElementById(id);
  s.hidden = false;
  s.scrollTop = 0;
  document.body.classList.add('sheet-open');
}
function closeSheets() {
  $('#sheet-backdrop').hidden = true;
  for (const s of document.querySelectorAll('.sheet')) s.hidden = true;
  document.body.classList.remove('sheet-open');
}
$('#sheet-backdrop').addEventListener('click', closeSheets);
for (const b of document.querySelectorAll('.sheet-close')) b.addEventListener('click', closeSheets);

// ---------- search / sort / filter controls ----------
const searchInput = $('#search-input');

// Re-run the list after a search, sort or filter change, starting from the top.
function applyView() {
  closeMenu();
  render();
  if (window.scrollY > 0) window.scrollTo(0, 0);
  $('#filter-apply').textContent = view.length === 1 ? 'Show 1 title' : `Show ${view.length.toLocaleString()} titles`;
}

let searchTimer = 0;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = searchInput.value.trim();
    if (q === ui.q) return;
    ui.q = q;
    applyView();
  }, 120);
});
searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') searchInput.blur(); });
// Touching the grid puts the keyboard away so you can see the results.
grid.addEventListener('pointerdown', () => { if (document.activeElement === searchInput) searchInput.blur(); });

function resetAll() {
  ui.q = '';
  searchInput.value = '';
  const f = ui.filters;
  for (const k of ['status', 'format', 'airing', 'decade', 'genre']) f[k].clear();
  f.year = null;
  syncFilterSheet();
  applyView();
}
$('#results-reset').addEventListener('click', resetAll);

// Sort sheet: one tap picks and closes. The choice is remembered.
$('#sort-btn').addEventListener('click', () => {
  closeMenu();
  $('#sort-list').innerHTML = SORTS.map(s => `<li><button type="button" class="option" role="menuitemradio" data-sort="${s.id}" aria-checked="${s.id === ui.sort}">
      <span class="option-text"><span class="option-label">${s.label}</span>${s.hint ? `<span class="option-hint">${s.hint}</span>` : ''}</span>
      <svg class="check" viewBox="0 0 12 10" aria-hidden="true"><path d="M1 5l3.5 3.5L11 1"/></svg>
    </button></li>`).join('');
  openSheet('sort-sheet');
});
$('#sort-list').addEventListener('click', e => {
  const opt = e.target.closest('[data-sort]');
  if (!opt) return;
  ui.sort = opt.dataset.sort;
  compare = SORT_BY_ID[ui.sort].cmp;
  store.setSort(ui.sort);
  closeSheets();
  applyView();
});

// Filter sheet: chips update the list live behind the sheet.
function buildFilterSheet() {
  const chip = (group, value, label) =>
    `<button type="button" class="chip" data-group="${group}" data-value="${value}" aria-pressed="false">${escapeHtml(label)}</button>`;
  const section = (title, body, note = '') =>
    `<section class="filter-section"><h3>${title}${note ? ` <span class="filter-note">${note}</span>` : ''}</h3><div class="chips">${body}</div></section>`;
  const allYears = new Set(items.flatMap(it => [...it.years]));
  const decades = [...new Set([...allYears].map(decadeOf))].sort((a, b) => b - a);
  const years = [...allYears].sort((a, b) => b - a);
  $('#filter-body').innerHTML = [
    section('Status', STATUSES.map(s => chip('status', s.id, s.label)).join('')),
    section('Type', Object.entries(FORMAT).map(([v, l]) => chip('format', v, l)).join('')),
    section('Airing', Object.entries(AIRING).map(([v, l]) => chip('airing', v, l)).join('')),
    section('Year', decades.map(d => chip('decade', d, decadeLabel(d))).join('') +
      `<label class="year-pick"><select id="year-select" aria-label="Exact year"><option value="">Exact year…</option>${years.map(y => `<option value="${y}">${y}</option>`).join('')}</select></label>`),
    section('Genre', catalog.genres.map((g, i) => chip('genre', i, g)).join(''), 'must have all chosen'),
  ].join('');
}

function syncFilterSheet() {
  const f = ui.filters;
  for (const c of document.querySelectorAll('#filter-body .chip')) {
    const v = ['decade', 'genre'].includes(c.dataset.group) ? Number(c.dataset.value) : c.dataset.value;
    c.setAttribute('aria-pressed', String(f[c.dataset.group].has(v)));
  }
  const sel = $('#year-select');
  if (sel) { sel.value = f.year ? String(f.year) : ''; sel.parentElement.classList.toggle('on', Boolean(f.year)); }
}

$('#filter-btn').addEventListener('click', () => {
  closeMenu();
  syncFilterSheet();
  $('#filter-apply').textContent = `Show ${view.length.toLocaleString()} titles`;
  openSheet('filter-sheet');
  $('#filter-body').scrollTop = 0;
});
$('#filter-body').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  const f = ui.filters;
  const group = c.dataset.group;
  const v = ['decade', 'genre'].includes(group) ? Number(c.dataset.value) : c.dataset.value;
  if (f[group].has(v)) f[group].delete(v); else f[group].add(v);
  if (group === 'decade') f.year = null; // a decade and an exact year don't mix
  syncFilterSheet();
  applyView();
});
$('#filter-body').addEventListener('change', e => {
  if (e.target.id !== 'year-select') return;
  ui.filters.year = Number(e.target.value) || null;
  if (ui.filters.year) ui.filters.decade.clear();
  syncFilterSheet();
  applyView();
});
$('#filter-clear').addEventListener('click', () => {
  const f = ui.filters;
  for (const k of ['status', 'format', 'airing', 'decade', 'genre']) f[k].clear();
  f.year = null;
  syncFilterSheet();
  applyView();
});
$('#filter-apply').addEventListener('click', closeSheets);

// ---------- backup: export / import ----------
$('#backup-btn').addEventListener('click', () => {
  closeMenu();
  const c = store.countStatuses(items);
  $('#backup-summary').textContent =
    `${c.watched.toLocaleString()} watched · ${c.progress.toLocaleString()} in progress are saved on this phone.`;
  const last = store.getLastBackup();
  const lastEl = $('#backup-last');
  lastEl.textContent = last ? `Last backup: ${store.timeAgo(last)}` : 'No backup yet';
  lastEl.classList.toggle('due', store.backupDue(items));
  openSheet('backup-sheet');
});

$('#export-btn').addEventListener('click', async () => {
  const result = await store.deliverFile(store.backupFile(items));
  if (result !== 'cancelled') {
    store.setLastBackup();
    updateBackupReminder();
    closeSheets();
    showToast('Backup file created');
  }
});

$('#import-btn').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const { saved, exportedAt } = store.parseBackup(await file.text());
    const n = Object.values(saved).filter(v => v.s !== 'never').length;
    const when = exportedAt ? ` from ${new Date(exportedAt).toLocaleDateString()}` : '';
    if (!confirm(`Restore ${n} marked titles${when}? This replaces the statuses on this phone.`)) return;
    store.save(saved);
    store.setLastBackup(Math.max(store.getLastBackup(), Date.parse(exportedAt) || 0)); // restoring from a backup counts as one
    for (const it of items) { it.status = 'never'; it.changedAt = 0; }
    applySaved();
    render();
    window.scrollTo(0, 0);
    closeSheets();
    showToast(`Restored ${n} titles`);
  } catch (err) {
    alert(err.message);
  }
});

// ---------- boot ----------
async function boot() {
  try {
    await loadCatalog();
    applySaved();
    store.requestPersistence();
    $('#loading').hidden = true;
    grid.setAttribute('aria-busy', 'false');
    buildFilterSheet();
    render();
    io.observe($('#sentinel'));
  } catch (err) {
    $('#loading').textContent = 'Could not load the catalog. Check your connection and reopen the app.';
    console.error(err);
  }
}
boot();

// ---------- back to top: tap the top bar (outside the search / buttons) ----------
$('.topbar').addEventListener('click', e => {
  if (e.target.closest('.toolbar')) return;
  closeMenu();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ---------- updates ----------
// A new version (an app change or the weekly catalog refresh) installs in the background and takes over;
// the bar offers a reload so the new files show up without closing the app.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) { $('#update-bar').hidden = false; document.body.classList.add('has-update'); }
    hadController = true;
  });
  navigator.serviceWorker.register('sw.js').then(reg => {
    // A home-screen app can stay open for days: check again whenever it comes back to the front.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
$('#update-reload').addEventListener('click', () => location.reload());

// Exposed for automated tests.
window.__app = {
  get items() { return items; }, get view() { return view; }, get shown() { return shown; },
  renderMore, byKey: k => byKey.get(String(k)), ui, norm,
};
