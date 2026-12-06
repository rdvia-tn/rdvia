# Rdvia landing page

Waitlist page in EN/FR/AR for testing whether small businesses in Tunisia want Rdvia, an AI receptionist for phone calls and WhatsApp.

Plain HTML + CSS + vanilla JS, no build step. Served by **Firebase Hosting**; sign-ups go straight from the browser to **Firestore** (no backend server), guarded by strict security rules and **App Check** with Fraud Defense (reCAPTCHA Enterprise). Firebase project: `rdvia-b824f`.

## Files
- `index.html`: markup, SEO/OG/hreflang tags, analytics consent banner
- `style.css`: styles, mobile-first, CSS logical properties for RTL
- `script.js`: config, language switching, form validation and submission, spam filtering, consent-gated analytics
- `i18n.js`: all text in all three languages (edit copy here)
- `firebase-config.js`: Firebase web config, Fraud Defense (reCAPTCHA Enterprise) site key, emulator settings
- `firebase-client.js`: Firestore + App Check (SDK 13.4.0 from gstatic), loaded on demand by `script.js`
- `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`: Firebase config
- `tests/firestore.rules.test.mjs`: security rules tests
- `scripts/export-waitlist.mjs`: export sign-ups to CSV
- `package.json`: dev tooling only (emulators, tests, export). Not deployed.
- `.github/workflows/`: CI/CD (see below); `.github/scripts/check-i18n.cjs` fails CI if a language is missing a key

Only `index.html`, `style.css`, `script.js`, `i18n.js`, `favicon.svg`, `firebase-config.js` and `firebase-client.js` are deployed (`hosting.ignore` in `firebase.json`).

## Local development
Requires Node 24.12+ and Java 21+ (Firestore emulator).

```bash
npm install
```

```bash
npm run dev
```

- Page: http://127.0.0.1:5000 (add `?lang=en|fr|ar` to force a language)
- Emulator UI (see sign-ups under Firestore → `waitlist`): http://127.0.0.1:4000

`npm run dev` generates `firebase.dev.json` (see Security headers) and runs `firebase emulators:start --project demo-rdvia --config firebase.dev.json`. The `demo-` project never touches real Firebase. On `localhost`/`127.0.0.1` the page always writes to the Firestore emulator; add `?prod=1` to write to the real project instead (needs the real config + an App Check debug token, see below).

## Tests
```bash
npm test
```
Starts the Firestore emulator and runs `tests/*.test.mjs` with the Node test runner: valid create, duplicate, missing/extra fields, bad enums, oversized strings, wrong types, ID mismatch, `consent: false`, client-set `created_at`, and denied get/list/update/delete.

```bash
npm run check
```
JS syntax, `htmlhint`, i18n key check (same as CI).

## Data model and security
Collection `waitlist`, document ID = WhatsApp number in E.164 (`+21620123456`).

| Field | Rule |
|---|---|
| `whatsapp` | string, E.164, must equal the document ID |
| `business_type` | `clinic` \| `dentist` \| `salon` \| `garage` \| `gym` |
| `business_name` | string ≤ 120 (may be empty) |
| `email` | string ≤ 254 (may be empty) |
| `consent` | must be `true` |
| `language` | `en` \| `fr` \| `ar` |
| `page`, `referrer` | string ≤ 500 (may be empty) |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | optional, string ≤ 200 |
| `created_at` | must equal `request.time` (`serverTimestamp()`) |

`firestore.rules` allows **create only** with exactly these keys; every read, list, update and delete from clients is denied, and everything else is denied by default. The client clamps strings to these limits before writing.

**Duplicates**: a second sign-up with the same number is an update, which the rules deny. The client treats that `permission-denied` as success, so the form never reveals whether a number is already on the list. `signup_success` is not sent for duplicates.

**Errors**: offline, a write that takes over 10 s (Firestore queues offline writes and never rejects), and any other error show the existing translated `errSubmit` message.

**Trade-off**: an App Check rejection is also `permission-denied`, so once enforcement is on, a visitor whose App Check token fails (e.g. an ad blocker blocking reCAPTCHA) sees success but is not stored. Check App Check metrics before enforcing (below).

**Fallback**: while `firebase-config.js` still contains `REPLACE_WITH…` values, the live site uses the old path: `FORM_ENDPOINT` in `script.js` (Formspree, Tally, a webhook, or a Google Apps Script web app), or preview mode if that is empty. For a Google Apps Script web app also set `FORM_NO_CORS = true`: Apps Script sends no CORS headers, so the default CORS request fails.

## App Check (Fraud Defense, formerly reCAPTCHA Enterprise)
reCAPTCHA Classic (v3) is deprecated in App Check, so the client uses `ReCaptchaEnterpriseProvider`.
1. Firebase console → **App Check → Apps** → your web app → **Fraud Defense** → Save (status *Registered*). Leave the reCAPTCHA (Classic) form empty.
2. Google Cloud console → **Security → Fraud Defense → Keys** → open the key used by App Check. Platform **Website**, score-based (no checkbox challenge). Domains: `rdvia-b824f.web.app`, `rdvia-b824f.firebaseapp.com`, your custom domain, and `localhost` if you test App Check locally.
2. Put its **site key** (public) in `firebase-config.js` → `RECAPTCHA_ENTERPRISE_SITE_KEY`.
3. Cost: Fraud Defense needs the Blaze plan and is free up to 10,000 assessments a month. Set a budget alert (Google Cloud console → **Billing → Budgets & alerts**).
4. Local testing against the real project (`http://127.0.0.1:5000/?prod=1`): on localhost the SDK runs in debug mode and prints a debug token in the browser console. Register it in **App Check → Apps → ⋮ → Manage debug tokens**. To reuse a fixed token, run `localStorage.setItem("rdvia_appcheck_debug", "<token>")` in the console. Never register debug tokens you don't control.
6. Deploy, then watch **App Check → APIs → Cloud Firestore** metrics for a few days. When almost all requests are *verified*, click **Enforce**. Enforcement can take up to 15 minutes to apply.

The Firestore emulator does not enforce App Check, and App Check is skipped for the `demo-rdvia` project.

## Deploy (CI/CD)
- `.github/workflows/firebase-hosting-pr.yml`: on every PR, `npm run check` + `npm test`, then a Hosting **preview channel** (expires after 7 days, URL posted as a PR comment). Skipped for PRs from forks.
- `.github/workflows/firebase-hosting-merge.yml`: on push to `main` (or manual run), `npm run check` + `npm test`, then `firebase deploy --only firestore:rules` and Hosting **live**.
- Both stamp `?v=__VERSION__` in `index.html`, `script.js` and `firebase-client.js` with the commit SHA, so CSS/JS/SVG can be cached for a year (`immutable`) while `index.html` is `no-cache`.
- Deploy jobs are skipped until `FIREBASE_PROJECT_ID` is set, so the tests still run before then.

GitHub settings (**Settings → Secrets and variables → Actions**):

| Kind | Name | Value |
|---|---|---|
| Secret | `FIREBASE_SERVICE_ACCOUNT` | the deploy service account's JSON key (whole file) |
| Variable | `FIREBASE_PROJECT_ID` | your Firebase project ID |

Deploy service account IAM roles (Google Cloud console → **IAM & Admin → IAM**):

| Role | ID | Why |
|---|---|---|
| Firebase Hosting Admin | `roles/firebasehosting.admin` | deploy live + preview channels |
| Firebase Rules Admin | `roles/firebaserules.admin` | deploy `firestore.rules` |
| API Keys Viewer | `roles/serviceusage.apiKeysViewer` | required by CLI deploys |
| Service Usage Consumer | `roles/serviceusage.serviceUsageConsumer` | CLI checks that APIs are enabled |

No Firestore data roles: the deploy account can't read sign-ups or create the database. Firebase Authentication Admin, which `firebase init hosting:github` also grants, is left out because the site uses no Auth (the CLI only logs a warning). Cloud Run Viewer is only needed for Hosting rewrites to Cloud Run/Functions.

Manual deploy from your machine (after `firebase login`):
```bash
npx firebase deploy --only firestore:rules,hosting --project rdvia-b824f
```
A manual deploy skips the `__VERSION__` stamping; prefer CI.

## Export sign-ups
```bash
GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json FIREBASE_PROJECT_ID=rdvia-b824f npm run export -- waitlist.csv
```
Writes a UTF-8 CSV with BOM (Excel shows Arabic correctly), sorted by `created_at`. The key needs read access to Firestore, e.g. **Cloud Datastore Viewer** (`roles/datastore.viewer`). Use a separate key from the deploy account and keep it out of the repo (`service-account*.json` is git-ignored). Against the emulator: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia npm run export`.

If Excel drops the leading `+` of the numbers, import with **Data → From Text/CSV** and set the `whatsapp` column to Text.

## Consent, privacy and spam
- **Signup consent**: a required checkbox; stored as `consent: true`.
- **Analytics consent**: GA4 loads only after the visitor clicks Accept. The choice is saved in `localStorage` (`rdvia_analytics`), and "Cookie settings" in the footer reopens the banner. Declining deletes any `_ga*` cookies.
- **Spam**: a hidden honeypot field (`website`) plus a 2-second minimum fill time (bots get the success screen, nothing is sent), App Check, and the create-only rules.
- **Testimonials**: removed. Made-up quotes skew a validation test. Add a section back only with real interview quotes, with permission.

## Analytics events
GA4 via gtag only (no Firebase Analytics, to avoid double counting). `cta_click` (cta_location), `language_switch` (from_language, to_language), `signup_success` (business_type; only after a real write, never bots, preview mode or duplicates). Every event includes `language`. No events are sent before consent.

## Security headers
Set in `firebase.json` for every response: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and a CSP allowing only self, Google Fonts, the gstatic Firebase SDK, Firestore and App Check endpoints, reCAPTCHA and GA4. If you add a third-party script, update the CSP. `npm run dev` serves `firebase.dev.json` instead (generated by `scripts/dev-config.mjs`, git-ignored): the same config with the local Firestore emulator added to `connect-src`.

## Remaining placeholders
1. `script.js`: `GA_ID` (your GA4 measurement ID, `G-…`). Empty = no analytics and no consent banner.
2. `index.html`: replace `https://rdvia.example` (canonical, hreflang, og:url) with your domain, and `contact@rdvia.example`.
3. Optional: add `og.png` (1200×630) and uncomment the `og:image` tag.
4. Testimonials: add only real quotes (see above).

Custom domain: Firebase console → **Hosting → Add custom domain**, then update the URLs in `index.html`.
