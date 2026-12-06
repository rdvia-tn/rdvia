# CLAUDE.md

Rdvia waitlist landing page (EN/FR/AR) on Firebase Hosting + Firestore. See README.md for setup.

## Conventions
- Vanilla only: plain HTML, CSS and JS. No framework, no bundler, no build step. The Firebase JS SDK is loaded as ES modules from `https://www.gstatic.com/firebasejs/<version>/` (pinned in `firebase-client.js`; only app, firestore, app-check).
- All user-facing copy lives in `i18n.js`, in all three languages (`en`, `fr`, `ar`). Arabic is right-to-left: use CSS logical properties, never hard-code left/right.
- Never change the design, layout, copy or translations unless explicitly asked.
- Analytics is GA4 via gtag only (consent-gated in `script.js`). Do not add Firebase Analytics.
- The Firestore schema is enforced in `firestore.rules`. If you change the payload in `firebase-client.js`, change the rules and `tests/firestore.rules.test.mjs` with it.
- Local asset URLs carry `?v=__VERSION__`; CI replaces it with the commit SHA. Keep it on any new local CSS/JS/SVG reference.
- New third-party origins must be added to the CSP in `firebase.json`.
- No secrets in the repo. The Firebase web config is public; service-account keys go in GitHub Secrets only.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `ci:`, `docs:`).

## Commands
- `npm test`: Firestore rules tests (starts the emulator; needs Java 21+)
- `npm run check`: JS syntax, htmlhint, i18n keys
- `npm run dev`: emulators (page at http://127.0.0.1:5000, UI at http://127.0.0.1:4000)
