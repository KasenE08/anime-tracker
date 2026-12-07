// Anime Tracker app.
const STATUSES = [
  { id: 'watched', label: 'Watched' },
  { id: 'progress', label: 'In progress' },
  { id: 'never', label: 'Never seen' },
];
const STATUS_RANK = { watched: 0, progress: 1, never: 2 };
const LABEL = Object.fromEntries(STATUSES.map(s => [s.id, s.label]));
const CHEVRON = '<svg class="chev" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>';
const BATCH = 120; // cards added per scroll step

const $ = sel => document.querySelector(sel);
const grid = $('#grid');
const menu = $('#status-menu');

let catalog = null;
let items = [];          // one per franchise group
let byKey = new Map();
let view = [];           // items in display order
let shown = 0;           // how many of `view` are in the DOM

// ---------- data ----------
async function loadCatalog() {
  const res = await fetch('data/catalog.json');
  if (!res.ok) throw new Error(`catalog ${res.status}`);
  catalog = await res.json();
  items = catalog.groups.map(g => ({ ...g, status: 'never' }));
  byKey = new Map(items.map(it => [String(it.k), it]));
}

const coverUrl = path => (!path ? '' : path.startsWith('http') ? path : catalog.coverBase + path);

// ---------- rendering ----------
// A-Z ignores leading punctuation, so ".hack//SIGN" sorts under H and '"Parade" de Satie' under P.
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true });

function sortDefault(list) {
  // Default sort: Watched > In progress > Never seen, then A-Z.
  return [...list].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || collator.compare(a.t, b.t));
}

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
  return `<article class="card" data-k="${item.k}">
    <h3 class="card-title" title="${t}">${t}</h3>
    <div class="cover"${bg}>${img}</div>
    <button class="pill" type="button" data-status="${item.status}" aria-haspopup="menu">
      <span class="pill-label">${LABEL[item.status]}</span>${CHEVRON}
    </button>
  </article>`;
}

function render() {
  view = sortDefault(items);
  shown = 0;
  grid.innerHTML = '';
  renderMore();
  updateCounts();
}

function renderMore() {
  if (shown >= view.length) return;
  const next = view.slice(shown, shown + BATCH);
  grid.insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
  shown += next.length;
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

function updateCounts() {
  const counts = { watched: 0, progress: 0, never: 0 };
  for (const it of items) counts[it.status]++;
  for (const s of STATUSES) document.querySelector(`.count[data-status="${s.id}"] .n`).textContent = counts[s.id].toLocaleString();
  $('#total').textContent = `${items.length.toLocaleString()} titles`;
}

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
  item.status = opt.dataset.status;
  openPill.dataset.status = item.status;
  openPill.querySelector('.pill-label').textContent = LABEL[item.status];
  updateCounts();
  closeMenu();
});

document.addEventListener('pointerdown', e => {
  if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('.pill')) closeMenu();
});
// Close when the page is actually scrolled (ignore tiny scroll events from the tap itself).
window.addEventListener('scroll', () => {
  if (openPill && Math.abs(window.scrollY - openScrollY) > 12) closeMenu();
}, { passive: true });
window.addEventListener('resize', closeMenu);

// ---------- boot ----------
async function boot() {
  try {
    await loadCatalog();
    $('#loading').hidden = true;
    grid.setAttribute('aria-busy', 'false');
    render();
    io.observe($('#sentinel'));
  } catch (err) {
    $('#loading').textContent = 'Could not load the catalog. Check your connection and reopen the app.';
    console.error(err);
  }
}
boot();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Exposed for automated tests.
window.__app = { get items() { return items; }, get view() { return view; }, get shown() { return shown; }, renderMore };
