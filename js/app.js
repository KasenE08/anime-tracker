import { LAYOUTS, DEFAULT_LAYOUT } from './layouts.js';
import { PLACEHOLDER } from './placeholder.js';

export const STATUSES = [
  { id: 'watched', label: 'Watched' },
  { id: 'progress', label: 'In progress' },
  { id: 'never', label: 'Never seen' },
];
const STATUS_RANK = { watched: 0, progress: 1, never: 2 };
const LABEL = Object.fromEntries(STATUSES.map(s => [s.id, s.label]));
const CHEVRON = '<svg class="chev" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>';

const items = PLACEHOLDER.map(x => ({ ...x }));
const byId = new Map(items.map(x => [x.id, x]));

const $ = sel => document.querySelector(sel);
const grid = $('#grid');
const menu = $('#status-menu');

// ---------- rendering ----------
function sortDefault(list) {
  // Default sort: Watched > In progress > Never seen, then A-Z.
  return [...list].sort((a, b) =>
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cardHtml(item) {
  const t = escapeHtml(item.title);
  return `<article class="card" data-id="${item.id}">
    <h3 class="card-title" title="${t}">${t}</h3>
    <div class="cover"><img src="${item.cover}" alt="" loading="lazy" decoding="async"></div>
    <button class="pill" type="button" data-status="${item.status}" aria-haspopup="menu">
      <span class="pill-dot"></span><span class="pill-label">${LABEL[item.status]}</span>${CHEVRON}
    </button>
  </article>`;
}

function render() {
  grid.innerHTML = sortDefault(items).map(cardHtml).join('');
  updateCounts();
}

function updateCounts() {
  const counts = { watched: 0, progress: 0, never: 0 };
  for (const it of items) counts[it.status]++;
  for (const s of STATUSES) {
    document.querySelector(`.count[data-status="${s.id}"] .n`).textContent = counts[s.id];
    document.querySelector(`.meter [data-status="${s.id}"]`).style.flexGrow = counts[s.id];
  }
  $('#total').textContent = `${items.length} titles`;
}

// ---------- status dropdown ----------
let openPill = null;
let openScrollY = 0;

function openMenu(pill) {
  const item = byId.get(pill.closest('.card').dataset.id);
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
  let left = Math.min(Math.max(8, r.left + r.width / 2 - mw / 2), vw - mw - 8);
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
  const card = openPill.closest('.card');
  const item = byId.get(card.dataset.id);
  item.status = opt.dataset.status;
  // Update in place (no re-sort) so the card doesn't jump away from your finger.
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

// ---------- layout switcher (Phase 1 only) ----------
const sheet = $('#sheet'), backdrop = $('#sheet-backdrop');

function currentLayoutId() {
  const id = document.documentElement.dataset.layout;
  return LAYOUTS.some(l => l.id === id) ? id : DEFAULT_LAYOUT;
}

function applyLayout(id) {
  const idx = LAYOUTS.findIndex(l => l.id === id);
  const layout = LAYOUTS[idx];
  document.documentElement.dataset.layout = id;
  localStorage.setItem('at.layout', id);
  document.querySelector('meta[name="theme-color"]').content = layout.theme;
  // iOS reads apple-touch-icon when you tap "Add to Home Screen", so the icon follows the chosen layout.
  $('#touch-icon').href = `icons/${id}-180.png`;
  $('#fav-icon').href = `icons/${id}-192.png`;
  $('#fab-icon').src = `icons/${id}-180.png`;
  $('#fab-label').textContent = idx + 1;
  for (const li of document.querySelectorAll('.layout-list li')) {
    li.classList.toggle('active', li.dataset.id === id);
  }
  closeMenu();
}

function buildSwitcher() {
  $('#layout-list').innerHTML = LAYOUTS.map((l, i) => {
    const p = l.pieces;
    return `<li data-id="${l.id}"><button type="button">
      <img src="icons/${l.id}-180.png" alt="" width="56" height="56">
      <span class="ll-text">
        <strong>${i + 1}. ${l.name}</strong>
        <small>${p.columns} columns · Top bar: ${p.topbar}</small>
        <small>Card: ${p.card} · Title: ${p.title} · Pill: ${p.pill}</small>
      </span>
    </button></li>`;
  }).join('');
  $('#layout-list').addEventListener('click', e => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    applyLayout(li.dataset.id);
    window.scrollTo(0, 0);
    toggleSheet(false);
  });
}

function toggleSheet(open) {
  sheet.hidden = !open;
  backdrop.hidden = !open;
  document.body.classList.toggle('sheet-open', open);
}

$('#switcher-fab').addEventListener('click', () => { closeMenu(); toggleSheet(sheet.hidden); });
backdrop.addEventListener('click', () => toggleSheet(false));

// ---------- boot ----------
buildSwitcher();
applyLayout(currentLayoutId());
render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Exposed for automated tests.
window.__app = { items, LAYOUTS, applyLayout, render };
