// Checks data/catalog.json. Also runs in the weekly refresh before anything is published.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cat = JSON.parse(readFileSync(join(root, 'data/catalog.json'), 'utf8'));
let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const G = cat.groups;
const groupOf = new Map();
for (const g of G) for (const e of g.e) groupOf.set(e.id, g);
const entries = G.flatMap(g => g.e);

console.log('Catalog');
check(`has a realistic number of groups (${G.length})`, G.length > 4000 && G.length < 30000);
check('group keys are unique', new Set(G.map(g => g.k)).size === G.length);
check('group key is the smallest entry id (stable across refreshes)', G.every(g => g.k === Math.min(...g.e.map(e => e.id))));
check('every entry appears in only one group', groupOf.size === entries.length);
check('only TV series and movies', entries.every(e => e.f === 'T' || e.f === 'M'));
check('no cancelled entries (only finished / airing / upcoming)', entries.every(e => ['F', 'A', 'U'].includes(e.a)));
check('group airing status is valid', G.every(g => ['F', 'A', 'U'].includes(g.a)));
check('every group has a title', G.every(g => typeof g.t === 'string' && g.t.trim()));
check('title is English, falling back to romaji', G.every(g => g.t === (g.e.find(e => e.t === g.t)?.t)));
check('genre indexes are valid', G.every(g => g.g.every(i => i >= 0 && i < cat.genres.length)));
const withCover = G.filter(g => g.c).length;
check(`covers present for nearly all groups (${withCover}/${G.length})`, withCover / G.length > 0.97);
check('fetch date recorded', !Number.isNaN(Date.parse(cat.fetchedAt)));
check('includes upcoming titles', G.some(g => g.a === 'U'));
check('includes airing titles', G.some(g => g.a === 'A'));

console.log('Franchise grouping');
const NARUTO = 20, SHIPPUDEN = 1735, BORUTO = 97938;
check('Naruto is in the catalog', groupOf.has(NARUTO));
check('Naruto + Naruto Shippuden share one card', groupOf.get(NARUTO) === groupOf.get(SHIPPUDEN));
check('Boruto is its own card', groupOf.has(BORUTO) && groupOf.get(BORUTO) !== groupOf.get(NARUTO));
const AOT = 16498, AOT_FINAL = 110277;
check('Attack on Titan seasons share one card', groupOf.has(AOT) && groupOf.get(AOT) === groupOf.get(AOT_FINAL));
const nar = groupOf.get(NARUTO);
check('Naruto card uses the first TV series for its title', nar && nar.t === 'Naruto');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
