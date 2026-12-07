// Phase 1 placeholder data: invented titles and generated covers. No real AniList data yet.
const TITLES = [
  'Crimson Horizon', 'Starfall Academy', 'Paper Lantern Detectives', 'Iron Petal',
  'The Quiet Blade of the Northern Wind and the Seven Forgotten Lanterns', 'Moonlit Courier',
  'Echoes of Aster', 'Kitsune Café', 'Blue Comet Racers', 'Hollow Crown', 'Tidebound',
  'My Neighbor Is Secretly a Retired Dragon Who Runs a Bakery', 'Velvet Static', 'Ronin Circuit',
  'Ashen Orchard', 'Sky Whale Postal Service', 'Glass Garden', 'Ninefold', 'Summer Signal',
  'Shadow Choir', 'Lucky Number Thirteen', 'Clockwork Fox', 'Snowline', 'Rumble Kitchen',
  'Polaris Drift', 'The Last Train to Hoshimachi', 'Ember Knights', 'Saltwater Diary',
  'Arcade Spirits', 'Silver Thread', 'Mecha Gardeners', 'Origami Heart', 'Night Market Heroes',
  'Thousand Year Homework', 'Wanderlight', 'Static Bloom', 'Cobalt Rain', 'Spirit Bus Line 9',
  'Rising Tempo', 'Lantern Sea', 'Granite Hearts', 'Ghost Signal FM', 'Second Moon',
  'Fox and Feather', 'Neon Sutra', 'Velocity Club', 'Cherry Bomb Detective Agency', 'Riverstone',
  'Under the Paper Sky', 'Little Witch of Route 4', 'Phantom Relay', 'Saffron Skies',
  'An Ordinary Villain Tries Very Hard to Become a Proper Hero Again', 'Bamboo Thunder',
  'Pixel Shrine', 'Overdrive Choir', 'Winter Ferris Wheel', 'Kaleido Edge', 'Mist Harbor', 'Zero Gravity Bento',
];

// A fixed mix so the three pill colors are visible in the preview (the real app starts all Never seen).
const DEMO_STATUS = ['watched', 'never', 'progress', 'never', 'watched', 'never', 'never', 'progress', 'watched', 'never'];

function initials(title) {
  return title.split(/\s+/).filter(w => /^[A-Z0-9]/.test(w)).slice(0, 2).map(w => w[0]).join('');
}

function cover(i, title) {
  const h = (i * 47) % 360;
  const h2 = (h + 50) % 360;
  const cx = 40 + (i * 37) % 120, cy = 60 + (i * 53) % 160, r = 40 + (i * 13) % 50;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 300'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='hsl(${h},65%,58%)'/><stop offset='1' stop-color='hsl(${h2},70%,24%)'/>` +
    `</linearGradient></defs><rect width='200' height='300' fill='url(#g)'/>` +
    `<circle cx='${cx}' cy='${cy}' r='${r}' fill='white' fill-opacity='.14'/>` +
    `<path d='M0 ${230 + (i % 5) * 8} Q100 ${200 + (i % 7) * 6} 200 ${240 - (i % 4) * 9} V300 H0Z' fill='black' fill-opacity='.22'/>` +
    `<text x='100' y='172' font-family='Helvetica,Arial,sans-serif' font-size='68' font-weight='700' ` +
    `fill='white' fill-opacity='.9' text-anchor='middle'>${initials(title)}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export const PLACEHOLDER = TITLES.map((title, i) => ({
  id: `p${i + 1}`,
  title,
  cover: cover(i, title),
  status: DEMO_STATUS[i % DEMO_STATUS.length],
}));
