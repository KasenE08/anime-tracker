# Anime Tracker

iPhone-only PWA for tracking every anime by franchise. Hosted on GitHub Pages.

**Live:** https://kasene08.github.io/anime-tracker/

Open it in Safari, then tap Share > Add to Home Screen. (If the icon or launch screen changes, remove the app from the home screen and add it again: iOS only reads them when it's added.)

## Data

- `data/catalog.json` is a snapshot of AniList: every non-adult TV series and movie, grouped into one card per franchise by following sequel/prequel links (OVAs, specials and music videos are left out).
- A GitHub Action (`.github/workflows/refresh-catalog.yml`) re-downloads it every Monday, so upcoming titles switch to airing and new ones appear. It can also be run by hand from the Actions tab.
- Each card is keyed by the smallest AniList id in its group, so statuses saved on the phone survive refreshes.

## Development

No build step for the app. Serve the folder with any static server, e.g. `python3 -m http.server`.

- `npm run fetch`: download AniList into `data/raw/` (about 20 minutes, rate-limited)
- `npm run build`: group it into `data/catalog.json`
- `npm test`: catalog checks + app checks (needs Playwright)
- `npm run screenshots`: refresh `docs/screenshots`
- `npm run icons`: render `icons/src/*.svg` to PNG
- `npm run splash`: render the iOS launch screens into `icons/splash/` and print their `<link>` tags for `index.html`
