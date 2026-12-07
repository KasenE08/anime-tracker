// The 10 Phase 1 layout options. Each one lists its "pieces" so they can be mixed:
// columns, top bar, card, title and pill styles.
export const LAYOUTS = [
  {
    id: 'midnight', name: 'Midnight', theme: '#0b1020',
    pieces: { columns: 4, topbar: 'Count chips', card: 'Rounded cover', title: '1 line', pill: 'Soft tint' },
  },
  {
    id: 'paper', name: 'Paper', theme: '#f2f2f7',
    pieces: { columns: 4, topbar: 'Big numbers', card: 'White card + shadow', title: '1 line', pill: 'Solid color' },
  },
  {
    id: 'neon', name: 'Neon Arcade', theme: '#050507',
    pieces: { columns: 4, topbar: 'Count chips', card: 'Glowing outline', title: 'Mono caps', pill: 'Outline glow' },
  },
  {
    id: 'sakura', name: 'Sakura', theme: '#fff0f3',
    pieces: { columns: 4, topbar: 'Progress bar', card: 'Extra rounded', title: '2 lines', pill: 'Pastel' },
  },
  {
    id: 'synthwave', name: 'Synthwave', theme: '#1a0933',
    pieces: { columns: 5, topbar: 'Progress bar', card: 'Gradient edge', title: '1 line', pill: 'Soft tint' },
  },
  {
    id: 'manga', name: 'Manga Ink', theme: '#ffffff',
    pieces: { columns: 4, topbar: 'Inline text', card: 'Ink border, square', title: 'Bold serif', pill: 'Ink border' },
  },
  {
    id: 'forest', name: 'Forest', theme: '#0e1a13',
    pieces: { columns: 4, topbar: 'Big numbers', card: 'Rounded cover', title: 'Serif, 2 lines', pill: 'Soft tint' },
  },
  {
    id: 'sunset', name: 'Sunset Polaroid', theme: '#fff6ec',
    pieces: { columns: 4, topbar: 'Count chips', card: 'Polaroid frame', title: '1 line', pill: 'Solid color' },
  },
  {
    id: 'glass', name: 'Frost Glass', theme: '#2a1b5c',
    pieces: { columns: 4, topbar: 'Frosted chips', card: 'Frosted tile', title: '1 line', pill: 'Frosted tint' },
  },
  {
    id: 'oled', name: 'OLED Compact', theme: '#000000',
    pieces: { columns: 5, topbar: 'Inline text + bar', card: 'Edge to edge', title: '1 line, small', pill: 'Dot + text' },
  },
];

export const DEFAULT_LAYOUT = 'midnight';
