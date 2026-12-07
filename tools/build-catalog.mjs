// Turns the raw AniList dump into data/catalog.json: one group per franchise.
// Usage: node tools/build-catalog.mjs [rawFile] [outFile]
//
// Grouping: entries joined by SEQUEL/PREQUEL links end up in the same group. Links are followed through
// every format (so TV -> OVA -> TV sequel still joins), but only TV series and movies are kept in a group.
// Adult entries are never downloaded. Cancelled entries are dropped.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = process.argv[2] || join(root, 'data/raw/anilist-raw.json');
const OUT = process.argv[3] || join(root, 'data/catalog.json');

const KEEP_FORMATS = new Set(['TV', 'MOVIE']);
const KEEP_STATUS = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'HIATUS']);
const LINKS = new Set(['SEQUEL', 'PREQUEL']);
const COVER_PREFIX = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/';

const raw = JSON.parse(readFileSync(RAW, 'utf8'));
const byId = new Map(raw.media.map(m => [m.id, m]));

// ---------- union-find over sequel/prequel links ----------
const parent = new Map();
const find = x => {
  while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
  return x;
};
const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb)); };
for (const id of byId.keys()) parent.set(id, id);
for (const m of byId.values()) {
  for (const e of m.relations?.edges || []) {
    if (LINKS.has(e.relationType) && e.node?.type === 'ANIME' && byId.has(e.node.id)) union(m.id, e.node.id);
  }
}

// ---------- build groups ----------
const dateKey = m => {
  const d = m.startDate || {};
  return d.year ? d.year * 10000 + (d.month || 12) * 100 + (d.day || 31) : 99999999; // unknown dates sort last
};
const kept = [...byId.values()].filter(m => KEEP_FORMATS.has(m.format) && KEEP_STATUS.has(m.status));
const buckets = new Map();
for (const m of kept) {
  const r = find(m.id);
  if (!buckets.has(r)) buckets.set(r, []);
  buckets.get(r).push(m);
}

const genreSet = new Set();
for (const m of kept) for (const g of m.genres || []) genreSet.add(g);
const GENRES = [...genreSet].sort();
const genreIdx = new Map(GENRES.map((g, i) => [g, i]));

const STATUS_CODE = { FINISHED: 'F', RELEASING: 'A', HIATUS: 'A', NOT_YET_RELEASED: 'U' };
const cover = url => (url && url.startsWith(COVER_PREFIX) ? url.slice(COVER_PREFIX.length) : url || '');

const groups = [];
for (const members of buckets.values()) {
  members.sort((a, b) => dateKey(a) - dateKey(b) || a.id - b.id);
  // Card shows the earliest TV series; a movie-only franchise shows its earliest movie.
  const rep = members.find(m => m.format === 'TV') || members[0];
  const codes = members.map(m => STATUS_CODE[m.status]);
  // Group airing status: Airing if anything is airing, else Upcoming if anything is announced, else Finished.
  const airing = codes.includes('A') ? 'A' : codes.includes('U') ? 'U' : 'F';
  const years = members.map(m => m.startDate?.year).filter(Boolean);
  const scored = members.filter(m => m.averageScore);
  const weight = scored.reduce((s, m) => s + (m.popularity || 1), 0);
  const genres = new Set(members.flatMap(m => m.genres || []));
  groups.push({
    k: Math.min(...members.map(m => m.id)), // stable key used to save your status
    t: rep.title.english || rep.title.romaji,
    r: rep.title.romaji,
    c: cover(rep.coverImage?.large),
    o: rep.coverImage?.color || null,
    y: years.length ? Math.min(...years) : null,
    f: [...new Set(members.map(m => m.format[0]))].sort().join(''), // "M", "T" or "MT"
    a: airing,
    g: [...genres].map(g => genreIdx.get(g)).sort((x, y) => x - y),
    p: Math.max(...members.map(m => m.popularity || 0)),
    s: weight ? Math.round(scored.reduce((s, m) => s + m.averageScore * (m.popularity || 1), 0) / weight) : null,
    e: members.map(m => ({
      id: m.id,
      t: m.title.english || m.title.romaji,
      r: m.title.romaji,
      f: m.format[0],
      y: m.startDate?.year || null,
      a: STATUS_CODE[m.status],
      c: cover(m.coverImage?.large),
    })),
  });
}
groups.sort((a, b) => a.k - b.k);

const catalog = {
  version: 1,
  fetchedAt: raw.fetchedAt,
  coverBase: COVER_PREFIX,
  genres: GENRES,
  groups,
};
writeFileSync(OUT, JSON.stringify(catalog));
const entries = groups.reduce((n, g) => n + g.e.length, 0);
console.log(`${raw.media.length} AniList entries -> ${kept.length} TV/movie entries -> ${groups.length} groups`);
console.log(`biggest groups: ${[...groups].sort((a, b) => b.e.length - a.e.length).slice(0, 8).map(g => `${g.t} (${g.e.length})`).join(', ')}`);
console.log(`wrote ${OUT} (${(JSON.stringify(catalog).length / 1e6).toFixed(2)} MB, ${entries} entries)`);
