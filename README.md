# Anime Tracker

iPhone-only PWA for tracking every anime by franchise. Hosted on GitHub Pages.

**Live:** https://kasene08.github.io/anime-tracker/

Open it in Safari, then tap Share > Add to Home Screen.

## Status

Phase 1: PWA shell, 10 layout options with icons, layout switcher. Uses placeholder data.

## Development

No build step. Serve the folder with any static server, e.g. `python3 -m http.server`.

- `npm test`: automated checks (needs Playwright)
- `npm run icons`: render `icons/src/*.svg` to PNG
- `npm run screenshots`: refresh `docs/screenshots`
