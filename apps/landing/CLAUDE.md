# CLAUDE.md (apps/landing)

Rdvia waitlist landing page (EN/FR/AR), served by Firebase Hosting from this folder. Sign-ups go to Firestore `waitlist` (rules in `infra/firestore.rules`). See `README.md` here for setup.

## Conventions
- Vanilla only: plain HTML, CSS and JS. No framework, no bundler, no build step, no TypeScript, no Prettier (this folder is in `.prettierignore`). The Firebase JS SDK is loaded as ES modules from `https://www.gstatic.com/firebasejs/<version>/` (pinned in `firebase-client.js`; only app, firestore, app-check).
- All user-facing copy lives in `i18n.js`, in all three languages (`en`, `fr`, `ar`). Arabic is right-to-left: use CSS logical properties, never hard-code left/right.
- Never change the design, layout, copy or translations unless explicitly asked.
- Analytics is GA4 via gtag only (consent-gated in `script.js`). Do not add Firebase Analytics.
- The Firestore schema is enforced in `infra/firestore.rules`. If you change the payload in `firebase-client.js`, change the rules and `infra/tests/firestore.rules.test.mjs` with it.
- Local asset URLs carry `?v=__VERSION__`; CI replaces it with the commit SHA (stamp step in `.github/workflows/firebase-hosting-*.yml`). Keep it on any new local CSS/JS/SVG reference.
- New third-party origins must be added to the CSP in the root `firebase.json`.
- Only `index.html`, `style.css`, `script.js`, `i18n.js`, `favicon.svg`, `firebase-config.js` and `firebase-client.js` are deployed. `hosting.ignore` in `firebase.json` excludes `package.json`, `README.md`, `CLAUDE.md` and `scripts/`; keep it that way for any new non-public file.

## Commands
- `pnpm --filter @rdvia/landing check`: JS syntax, htmlhint, i18n keys
- `pnpm --filter @rdvia/landing lint`: ESLint (code is linted as written; never auto-fix here)
- `pnpm dev` (repo root): emulators, page at http://127.0.0.1:5000
