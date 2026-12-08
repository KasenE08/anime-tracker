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
