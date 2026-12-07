// Downloads every non-adult anime from AniList (all formats, so sequel chains can be followed
// through OVAs/specials) into a raw cache file. build-catalog.mjs turns that into data/catalog.json.
// Usage: node tools/fetch-anilist.mjs [outFile]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] || join(root, 'data/raw/anilist-raw.json');
// AniList refuses to page deeper than 5000 results per query, so the catalog is fetched in slices:
// by airing status, then by start-date range (split further whenever a slice hits the limit).
// Entries with no start date sort first under START_DATE, so they are read separately.
const FIELDS = `id format status
      title { romaji english }
      startDate { year month day }
      genres popularity averageScore
      coverImage { large color }
      relations { edges { relationType node { id type } } }`;
const QUERY = `query ($page: Int, $status: MediaStatus, $from: FuzzyDateInt, $to: FuzzyDateInt, $sort: [MediaSort]) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    media(type: ANIME, isAdult: false, status: $status, startDate_greater: $from, startDate_lesser: $to, sort: $sort) {
      ${FIELDS}
    }
  }
}`;
const STATUSES = ['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'HIATUS', 'CANCELLED'];
const MAX_PAGE = 100; // 100 x 50 = the 5000-entry limit
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(variables) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: QUERY, variables }),
      });
    } catch (e) {
      if (attempt > 6) throw e;
      await sleep(5000 * attempt);
      continue;
    }
    if (res.status === 429) {
      const wait = (+res.headers.get('retry-after') || 60) * 1000 + 1000;
      console.log(`rate limited, waiting ${wait / 1000}s`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      if (attempt > 6) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      await sleep(5000 * attempt);
      continue;
    }
    const json = await res.json();
    if (json.errors) throw new Error(JSON.stringify(json.errors));
    return json.data.Page;
  }
}

const found = new Map();
let requests = 0;
async function page(vars) {
  requests++;
  const p = await request(vars);
  for (const m of p.media) found.set(m.id, m);
  if (requests % 25 === 0) console.log(`${requests} requests, ${found.size} entries`);
  await sleep(2100); // stay under AniList's 30 requests/minute
  return p;
}

// Dated entries in [from, to) for one status. Splits the range in half if it is too big for one query.
async function slice(status, fromYear, toYear) {
  const vars = { status, from: fromYear * 10000 - 1, to: toYear * 10000, sort: ['ID'] };
  for (let n = 1; n <= MAX_PAGE; n++) {
    const p = await page({ ...vars, page: n });
    if (!p.pageInfo.hasNextPage) return;
  }
  if (toYear - fromYear <= 1) throw new Error(`more than 5000 ${status} entries in ${fromYear}`);
  const mid = Math.floor((fromYear + toYear) / 2);
  console.log(`splitting ${status} ${fromYear}-${toYear}`);
  await slice(status, fromYear, mid);
  await slice(status, mid, toYear);
}

// Undated entries come first when sorted by start date; read until the first dated one.
async function undated(status) {
  for (let n = 1; n <= MAX_PAGE; n++) {
    const p = await page({ status, sort: ['START_DATE', 'ID'], page: n });
    if (!p.pageInfo.hasNextPage || p.media.some(m => m.startDate?.year)) return;
  }
  throw new Error(`more than 5000 undated ${status} entries`);
}

const thisYear = new Date().getFullYear();
const RANGES = [[1900, 1990], [1990, 2000], [2000, 2006], [2006, 2010], [2010, 2012], [2012, 2014], [2014, 2016], [2016, 2018], [2018, 2020],
  [2020, 2022], [2022, 2024], [2024, thisYear], [thisYear, 2100]];
for (const status of STATUSES) {
  console.log(`-- ${status}`);
  await undated(status);
  for (const [a, b] of RANGES) await slice(status, a, b);
}
const all = [...found.values()].sort((a, b) => a.id - b.id);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetchedAt: new Date().toISOString(), media: all }));
console.log(`done: ${all.length} entries in ${requests} requests -> ${OUT}`);
