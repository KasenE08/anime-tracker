// Turns the raw AniList dump into data/catalog.json: one card per franchise, no duplicates.
// Usage: node tools/build-catalog.mjs [rawFile] [outFile]
//
// Grouping follows AniList's links between anime, through every format (TV -> OVA -> movie still joins),
// but only series (TV + web/ONA) and movies are kept on a card. Adult entries are never downloaded; cancelled ones are dropped.
//  - Sequel/prequel links always join (Naruto -> Shippuden -> Boruto).
//  - Side story, parent, spin-off, summary and alternative-version links also join (Dragon Ball movies, Fate/...).
//  - Crossovers are the exception: an entry that is a child of two different franchises
//    (Lupin the 3rd vs Detective Conan) would chain them together, so it is attached only to the
//    more popular of its parents.
//  - Looser "other" and shared-character links join only when both titles start with the same two words
//    (Code Geass / Code Geass: Akito the Exiled), so cameos don't merge unrelated shows.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = process.argv[2] || join(root, 'data/raw/anilist-raw.json');
const OUT = process.argv[3] || join(root, 'data/catalog.json');

const KEEP_FORMATS = new Set(['TV', 'ONA', 'MOVIE']); // ONA (web series) counts as a series
const KEEP_STATUS = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'HIATUS']);
const SEQUEL_LINKS = new Set(['SEQUEL', 'PREQUEL']);
const FRANCHISE_LINKS = new Set(['SIDE_STORY', 'PARENT', 'SPIN_OFF', 'SUMMARY', 'ALTERNATIVE']);
const LOOSE_LINKS = new Set(['OTHER', 'CHARACTER']); // followed only when both titles share a name
const COVER_PREFIX = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/';

const raw = JSON.parse(readFileSync(RAW, 'utf8'));
const byId = new Map(raw.media.map(m => [m.id, m]));
const links = m => (m.relations?.edges || []).filter(e => e.node?.type === 'ANIME' && byId.has(e.node.id));

// ---------- union-find ----------
function unionFind() {
  const parent = new Map([...byId.keys()].map(id => [id, id]));
  const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb)); };
  return { find, union };
}

// ---------- title comparison (only used to tell crossovers apart) ----------
const LEAD_WORDS = new Set(['zoku', 'new', 'shin', 're', 'motto', 'the', 'gekijouban', 'eiga', 'movie', 'mobile', 'kidou', 'theatrical']);
function headWord(title) {
  const words = (title || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9./ ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && LEAD_WORDS.has(words[0])) words.shift();
  const w = (words[0] || '').split('/')[0].replace(/\.+$/, '');
  return /[a-z]/.test(w) ? w.replace(/\d+$/, '') : w; // "tsugumomo2" -> "tsugumomo", but "86" stays "86"
}
const heads = m => [m.title.romaji, m.title.english].map(headWord).filter(Boolean);
const sharedEnding = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++; return i; };
const prefixOf = (a, b) => a.length >= 4 && b.startsWith(a);
const sameName = (a, b) => heads(a).some(x => heads(b).some(y =>
  x === y || prefixOf(x, y) || prefixOf(y, x) || sharedEnding(x, y) >= 5));
// Stricter check for loose links: the first two words must match ("Code Geass: ..." / "Code Geass: ...").
const twoWords = t => (t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(w => w && !LEAD_WORDS.has(w)).slice(0, 2).join(' ');
const sameTitleStart = (a, b) => {
  const A = [a.title.romaji, a.title.english].map(twoWords).filter(w => w.includes(' '));
  const B = [b.title.romaji, b.title.english].map(twoWords).filter(w => w.includes(' '));
  return A.some(x => B.includes(x));
};

// 1. Sequel chains.
const chains = unionFind();
for (const m of byId.values()) for (const e of links(m)) if (SEQUEL_LINKS.has(e.relationType)) chains.union(m.id, e.node.id);

// 2. Crossovers: children of two sequel chains whose names don't match. An entry's parents are the
//    entries it names as PARENT plus the entries that list it as their SIDE_STORY.
const parentsOf = new Map([...byId.keys()].map(id => [id, new Map()]));
for (const m of byId.values()) {
  for (const e of links(m)) {
    if (e.relationType === 'PARENT') parentsOf.get(m.id).set(e.node.id, byId.get(e.node.id));
    if (e.relationType === 'SIDE_STORY') parentsOf.get(e.node.id).set(m.id, m);
  }
}
const crossoverParent = new Map(); // crossover id -> the one parent it is attached to
for (const m of byId.values()) {
  const byChain = new Map();
  for (const p of parentsOf.get(m.id).values()) byChain.set(chains.find(p.id), p);
  const ps = [...byChain.values()];
  if (ps.some((a, i) => ps.some((b, j) => j > i && !sameName(a, b)))) {
    crossoverParent.set(m.id, ps.reduce((best, p) => ((p.popularity || 0) > (best.popularity || 0) ? p : best)).id);
  }
}

// 3. Franchises.
const { find, union } = unionFind();
for (const m of byId.values()) {
  for (const e of links(m)) {
    const other = e.node.id;
    if (SEQUEL_LINKS.has(e.relationType)) union(m.id, other);
    else if (crossoverParent.has(m.id) || crossoverParent.has(other)) continue;
    else if (FRANCHISE_LINKS.has(e.relationType)) union(m.id, other);
    else if (LOOSE_LINKS.has(e.relationType) && sameTitleStart(m, byId.get(other))) union(m.id, other);
  }
}
for (const [id, parentId] of crossoverParent) union(id, parentId);

// Distinctive shared word (5+ letters, not a generic word), used only for small leftovers below.
const GENERIC = new Set(['movie', 'season', 'story', 'world', 'special', 'final', 'first', 'second', 'third', 'night', 'great',
  'little', 'magic', 'super', 'adventure', 'legend', 'chapter', 'shinsaku', 'gekijouban', 'theatrical', 'version', 'there', 'their']);
const words = m => new Set([m.title.romaji, m.title.english].join(' ').toLowerCase().normalize('NFKD')
  .replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length >= 5 && !GENERIC.has(w)));
const shareWord = (a, b) => { const B = words(b); return [...words(a)].some(w => B.has(w)); };

// 4. Small leftovers (3 entries or fewer) join the franchise they share characters with, if the names match
//    or share a distinctive word (Precure Miracle Universe -> Star Twinkle Precure).
//    Each joins one franchise only, so two big franchises are never merged this way.
const sizeOf = new Map();
for (const m of byId.values()) if (KEEP_FORMATS.has(m.format)) sizeOf.set(find(m.id), (sizeOf.get(find(m.id)) || 0) + 1);
const moves = [];
for (const m of byId.values()) {
  const own = find(m.id);
  if ((sizeOf.get(own) || 0) > 3 || crossoverParent.has(m.id)) continue;
  const votes = new Map();
  for (const e of links(m)) {
    const other = byId.get(e.node.id), target = find(other.id);
    if (crossoverParent.has(other.id) || target === own || !(LOOSE_LINKS.has(e.relationType) || FRANCHISE_LINKS.has(e.relationType)) || !(sameName(m, other) || shareWord(m, other))) continue;
    votes.set(target, (votes.get(target) || 0) + 1);
  }
  const best = [...votes].sort((a, b) => b[1] - a[1] || (sizeOf.get(b[0]) || 0) - (sizeOf.get(a[0]) || 0))[0];
  if (best && (sizeOf.get(best[0]) || 0) >= (sizeOf.get(own) || 0)) moves.push([m.id, best[0]]);
}
for (const [id, target] of moves) union(id, target);

// 5. New seasons AniList hasn't linked yet: "Title Season 2", "Title 2nd Season", "Title Part 2", "Title II",
//    "Title 2" join the card that has an entry named exactly "Title".
const norm = t => (t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const SEASON_MARK = [
  /\s*[:\-]?\s*(season|part|cour)\s*\d+\b.*$/i,
  /\s*[:\-]?\s*\d+(st|nd|rd|th)\s+(season|part|cour)\b.*$/i,
  /\s*[:\-]?\s*(the\s+)?final\s+season\b.*$/i,
  /\s+(ii|iii|iv|v|vi)$/i,
  /\s+\d{1,2}$/,
];
const baseTitle = t => { for (const re of SEASON_MARK) { const b = t.replace(re, ''); if (b !== t && b.trim().length >= 3) return b; } return null; };
const titleIndex = new Map(); // exact title -> entry
for (const m of byId.values()) for (const t of [m.title.romaji, m.title.english]) if (t && !titleIndex.has(norm(t))) titleIndex.set(norm(t), m);
let seasonMerges = 0;
for (const m of byId.values()) {
  if (!KEEP_FORMATS.has(m.format)) continue;
  for (const t of [m.title.english, m.title.romaji]) {
    const base = t && baseTitle(t);
    const match = base && titleIndex.get(norm(base));
    if (match && KEEP_FORMATS.has(match.format) && find(match.id) !== find(m.id)) { union(m.id, match.id); seasonMerges++; break; }
  }
}

// ---------- build groups ----------
const dateKey = m => {
  const d = m.startDate || {};
  return d.year ? d.year * 10000 + (d.month || 12) * 100 + (d.day || 31) : 99999999; // unknown dates sort last
};
// AniList placeholder entries for unnamed projects carry no useful information.
const PLACEHOLDER = /^\(?\s*title to be announced\s*\)?$/i;
const kept = [...byId.values()].filter(m => KEEP_FORMATS.has(m.format) && KEEP_STATUS.has(m.status) && !PLACEHOLDER.test(m.title.romaji || ''));
const buckets = new Map();
for (const m of kept) {
  const r = find(m.id);
  if (!buckets.has(r)) buckets.set(r, []);
  buckets.get(r).push(m);
}

// Every release in a franchise (any format but music videos) counts toward its airing status,
// so a franchise whose first season was web-only isn't "Upcoming" when its TV sequel is announced.
const releasesByGroup = new Map();
for (const m of byId.values()) {
  if (m.format === 'MUSIC' || !KEEP_STATUS.has(m.status)) continue;
  const r = find(m.id);
  if (!releasesByGroup.has(r)) releasesByGroup.set(r, []);
  releasesByGroup.get(r).push(m);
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
  // Card shows the earliest TV series that is at least 10% as popular as the franchise's most popular entry
  // (Mobile Suit Gundam, Detective Conan), so an obscure related show that aired first doesn't name the card.
  // A movie-only franchise shows its earliest movie.
  const topPop = Math.max(...members.map(m => m.popularity || 0));
  const notable = m => (m.popularity || 0) >= topPop * 0.1;
  const series = m => m.format === 'TV' || m.format === 'ONA';
  const rep = members.find(m => series(m) && notable(m)) || members.find(series) || members.find(notable) || members[0];
  const codes = (releasesByGroup.get(find(members[0].id)) || members).map(m => STATUS_CODE[m.status]);
  // Airing if anything is airing now; Upcoming only if nothing in the franchise has aired yet; else Finished.
  const airing = codes.includes('A') ? 'A' : codes.every(c => c === 'U') ? 'U' : 'F';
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
    f: [...new Set(members.map(m => (m.format === 'MOVIE' ? 'M' : 'T')))].sort().join(''), // "M", "T" or "MT" (T = TV or web series)
    a: airing,
    g: [...genres].map(g => genreIdx.get(g)).sort((x, y) => x - y),
    p: Math.max(...members.map(m => m.popularity || 0)),
    s: weight ? Math.round(scored.reduce((s, m) => s + m.averageScore * (m.popularity || 1), 0) / weight) : null,
    e: members.map(m => ({
      id: m.id,
      t: m.title.english || m.title.romaji,
      r: m.title.romaji,
      f: m.format === 'MOVIE' ? 'M' : 'T',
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
console.log(`${crossoverParent.size} crossovers attached to one parent, ${seasonMerges} unlinked seasons merged by title`);
console.log(`${raw.media.length} AniList entries -> ${kept.length} series/movie entries -> ${groups.length} groups`);
console.log(`biggest groups: ${[...groups].sort((a, b) => b.e.length - a.e.length).slice(0, 8).map(g => `${g.t} (${g.e.length})`).join(', ')}`);
console.log(`wrote ${OUT} (${(JSON.stringify(catalog).length / 1e6).toFixed(2)} MB, ${entries} entries)`);
