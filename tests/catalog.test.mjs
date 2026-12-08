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
check('only series (TV/web) and movies', entries.every(e => e.f === 'T' || e.f === 'M'));
check('no cancelled entries (only finished / airing / upcoming)', entries.every(e => ['F', 'A', 'U'].includes(e.a)));
check('group airing status is valid', G.every(g => ['F', 'A', 'U'].includes(g.a)));
check('every group has a title', G.every(g => typeof g.t === 'string' && g.t.trim()));
check('title is English, falling back to romaji', G.every(g => g.t === (g.e.find(e => e.t === g.t)?.t)));
check('genre indexes are valid', G.every(g => g.g.every(i => i >= 0 && i < cat.genres.length)));
const withCover = G.filter(g => g.c).length;
check(`covers present for nearly all groups (${withCover}/${G.length})`, withCover / G.length > 0.97);
check('fetch date recorded', !Number.isNaN(Date.parse(cat.fetchedAt)));
check('includes upcoming titles', G.some(g => g.a === 'U'));
check('Upcoming only when nothing in the franchise has aired yet', G.filter(g => g.a === 'U').every(g => g.e.every(e => e.a === 'U')));
const sakamoto = G.find(g => g.e.some(e => e.id === 204363));
check('Sakamoto Days season 1 (web) and season 2 share one card', sakamoto && sakamoto.e.some(e => e.id === 177709));
check('JoJo card includes Stone Ocean (web)', groupOf.get(14719) && groupOf.get(14719) === groupOf.get(131942));
check('Sakamoto Days S2 is not Upcoming (S1 already aired online)', !sakamoto || sakamoto.a !== 'U');
check('franchise with aired seasons is never Upcoming', G.filter(g => g.e.some(e => e.a === 'F')).every(g => g.a !== 'U'));
check('includes airing titles', G.some(g => g.a === 'A'));

console.log('Franchise grouping');
const NARUTO = 20, SHIPPUDEN = 1735, BORUTO = 97938;
check('Naruto is in the catalog', groupOf.has(NARUTO));
check('Naruto + Naruto Shippuden share one card', groupOf.get(NARUTO) === groupOf.get(SHIPPUDEN));
check('Boruto is in the Naruto card', groupOf.get(BORUTO) === groupOf.get(NARUTO));
const cardsMatching = re => G.filter(g => g.e.some(e => re.test(e.t) || re.test(e.r))).length;
for (const [name, re] of [['Dragon Ball', /dragon ball/i], ['Naruto/Boruto', /naruto|boruto/i], ['One Piece', /one piece/i],
  ['Pokémon', /pok[eé]mon/i], ['Detective Conan', /detective conan|meitantei conan/i], ['Gundam', /gundam/i],
  ['Code Geass', /code geass/i], ['Madoka Magica', /madoka/i], ['Fate', /^fate\//i], ['Attack on Titan', /attack on titan/i]]) {
  check(`${name} is exactly one card`, cardsMatching(re) === 1, `${cardsMatching(re)} cards`);
}
const LUPIN = 1412, CONAN = 235, DB = 223, DBZ = 813, SLUMP = 2222;
check('Dragon Ball + Dragon Ball Z share one card', groupOf.get(DB) === groupOf.get(DBZ));
check('crossovers do not merge franchises (Lupin vs Detective Conan)', groupOf.has(LUPIN) && groupOf.get(LUPIN) !== groupOf.get(CONAN));
check('Detective Conan card is titled Detective Conan', groupOf.get(CONAN)?.t === 'Detective Conan', groupOf.get(CONAN)?.t);
check('Yaiba (crossover only) is not merged into Detective Conan', groupOf.get(2335) !== groupOf.get(CONAN));
check('Gundam card is titled Mobile Suit Gundam', groupOf.get(80)?.t === 'Mobile Suit Gundam', groupOf.get(80)?.t);
check('no giant over-merged card (largest under 120 entries)', Math.max(...G.map(g => g.e.length)) < 120);
const AOT = 16498, AOT_FINAL = 110277;
check('Attack on Titan seasons share one card', groupOf.has(AOT) && groupOf.get(AOT) === groupOf.get(AOT_FINAL));
const nar = groupOf.get(NARUTO);
check('Naruto card uses the first TV series for its title', nar && nar.t === 'Naruto');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
