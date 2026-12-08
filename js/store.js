// Statuses saved on the device (localStorage), plus backup file export/import.
//
// Saved shape: { "<group key>": { s: "watched" | "progress" | "never", t: <ms timestamp of last change> } }
// A group key is the smallest AniList id in the franchise, so it survives weekly catalog refreshes.
// If a refresh merges two franchises, the old key is still an entry id inside the new group and is
// mapped over on load (the most recent change wins).

export const STORAGE_KEY = 'at.statuses.v1';
export const VALID = new Set(['watched', 'progress', 'never']);

export function loadSaved() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export function save(saved) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

// Ask the browser not to clear our data under storage pressure (best effort).
export function requestPersistence() {
  navigator.storage?.persist?.().catch(() => {});
}

// Map saved keys onto the current catalog. Returns { statuses: Map(key -> {s, t}), changed }.
export function resolve(saved, groupKeys, groupOfEntry) {
  const statuses = new Map();
  let changed = false;
  for (const [key, val] of Object.entries(saved)) {
    if (!val || !VALID.has(val.s)) { changed = true; continue; }
    const k = groupKeys.has(key) ? key : groupOfEntry.get(key);
    if (!k) continue; // franchise no longer in the catalog: keep it saved in case it comes back
    if (k !== key) changed = true;
    const prev = statuses.get(k);
    if (!prev || (val.t || 0) > (prev.t || 0)) statuses.set(k, { s: val.s, t: val.t || 0 });
  }
  return { statuses, changed };
}

// ---------- backup file ----------
export function backupFile(items) {
  const statuses = {};
  for (const it of items) {
    if (it.status === 'never' && !it.changedAt) continue;
    statuses[it.k] = { s: it.status, t: it.changedAt || 0, title: it.t };
  }
  const body = {
    app: 'anime-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: countStatuses(items),
    statuses,
  };
  const date = new Date().toISOString().slice(0, 10);
  return new File([JSON.stringify(body, null, 1)], `anime-tracker-backup-${date}.json`, { type: 'application/json' });
}

export function countStatuses(items) {
  const c = { watched: 0, progress: 0, never: 0 };
  for (const it of items) c[it.status]++;
  return c;
}

// Parse a backup file's text. Throws a readable error if it isn't one.
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file isn’t an Anime Tracker backup.'); }
  if (!data || data.app !== 'anime-tracker' || typeof data.statuses !== 'object') {
    throw new Error('That file isn’t an Anime Tracker backup.');
  }
  const saved = {};
  for (const [k, v] of Object.entries(data.statuses)) {
    if (v && VALID.has(v.s)) saved[k] = { s: v.s, t: Number(v.t) || 0 };
  }
  return { saved, exportedAt: data.exportedAt };
}

// Share sheet on iPhone (Save to Files, AirDrop...), plain download elsewhere.
export async function deliverFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

// ---------- backup reminder ----------
const LAST_BACKUP_KEY = 'at.lastBackup';
export const REMIND_AFTER_MS = 14 * 24 * 60 * 60 * 1000; // two weeks

export const getLastBackup = () => Number(localStorage.getItem(LAST_BACKUP_KEY)) || 0;
export const setLastBackup = (t = Date.now()) => localStorage.setItem(LAST_BACKUP_KEY, String(t));

// Due when something changed since the last backup and that backup is over two weeks old (or never made).
export function backupDue(items, now = Date.now()) {
  const last = getLastBackup();
  const lastChange = items.reduce((m, it) => Math.max(m, it.changedAt || 0), 0);
  return lastChange > last && now - last > REMIND_AFTER_MS;
}

export function timeAgo(t, now = Date.now()) {
  const days = Math.floor((now - t) / 86400000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return `${Math.floor(days / 30)} months ago`;
}

// ---------- remembered sort ----------
export const SORT_KEY = 'at.sort';
export const getSort = () => localStorage.getItem(SORT_KEY) || '';
export const setSort = id => localStorage.setItem(SORT_KEY, id);
