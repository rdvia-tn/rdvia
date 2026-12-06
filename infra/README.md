# infra

Firebase configuration and tooling for the Rdvia monorepo (workspace package `@rdvia/infra`). `firebase.json` and `.firebaserc` stay at the repo root (ADR-0003); everything else lives here.

## Files

- `firestore.rules`: Firestore security rules (deny by default; today only `waitlist` create)
- `firestore.indexes.json`: composite indexes
- `tests/firestore.rules.test.mjs`: rules tests on the Firestore emulator (Node test runner)
- `scripts/dev-config.mjs`: writes `firebase.dev.json` (git-ignored) for `pnpm dev`: `firebase.json` + the local Firestore emulator in the CSP
- `scripts/export-waitlist.mjs`: export `waitlist` to CSV
- `package.json`: pins `firebase-tools`, `firebase-admin`, `firebase` and `@firebase/rules-unit-testing`

## Commands (from the repo root)

```bash
pnpm dev          # emulators: page http://127.0.0.1:5000, UI http://127.0.0.1:4000
pnpm test:rules   # rules tests (starts the Firestore emulator; needs Java 21+)
```

The emulators use the `demo-rdvia` project ID, which never touches real Firebase resources.

## Environment variables

No service reads environment variables yet. The export script uses:

| Variable                         | Used by | Value                                                                                                              |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `GOOGLE_APPLICATION_CREDENTIALS` | export  | Path to a service-account key with Firestore read access (never commit it; `service-account*.json` is git-ignored) |
| `FIREBASE_PROJECT_ID`            | export  | Project to read from (else `GOOGLE_CLOUD_PROJECT`, else the key's project)                                         |
| `FIRESTORE_EMULATOR_HOST`        | export  | `127.0.0.1:8080` to read from the emulator instead                                                                 |

## Deploy (CI/CD)

- `.github/workflows/firebase-hosting-pr.yml`: on every PR, CI (`ci.yml`: format, lint, typecheck, checks, tests incl. Firestore rules, build), then a Hosting **preview channel** of `apps/landing` (expires after 7 days, URL posted as a PR comment). Skipped for PRs from forks.
- `.github/workflows/firebase-hosting-merge.yml`: on push to `main` (or manual run), CI, then `firebase deploy --only firestore:rules` and Hosting **live**.
- Both stamp `?v=__VERSION__` in `apps/landing/index.html`, `script.js` and `firebase-client.js` with the commit SHA, so CSS/JS/SVG can be cached for a year (`immutable`) while `index.html` is `no-cache`.
- Deploy jobs are skipped until `FIREBASE_PROJECT_ID` is set, so the tests still run before then.

GitHub settings (**Settings → Secrets and variables → Actions**):

| Kind     | Name                       | Value                                              |
| -------- | -------------------------- | -------------------------------------------------- |
| Secret   | `FIREBASE_SERVICE_ACCOUNT` | the deploy service account's JSON key (whole file) |
| Variable | `FIREBASE_PROJECT_ID`      | your Firebase project ID                           |

Deploy service account IAM roles (Google Cloud console → **IAM & Admin → IAM**):

| Role                   | ID                                        | Why                              |
| ---------------------- | ----------------------------------------- | -------------------------------- |
| Firebase Hosting Admin | `roles/firebasehosting.admin`             | deploy live + preview channels   |
| Firebase Rules Admin   | `roles/firebaserules.admin`               | deploy `firestore.rules`         |
| API Keys Viewer        | `roles/serviceusage.apiKeysViewer`        | required by CLI deploys          |
| Service Usage Consumer | `roles/serviceusage.serviceUsageConsumer` | CLI checks that APIs are enabled |

No Firestore data roles: the deploy account can't read sign-ups or create the database. Firebase Authentication Admin, which `firebase init hosting:github` also grants, is left out because the site uses no Auth (the CLI only logs a warning). Cloud Run Viewer is only needed for Hosting rewrites to Cloud Run/Functions.

Manual deploy from your machine (after `firebase login`):

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only firestore:rules,hosting --project rdvia-b824f
```

A manual deploy skips the `__VERSION__` stamping; prefer CI.

## Export sign-ups

```bash
GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json FIREBASE_PROJECT_ID=rdvia-b824f pnpm export waitlist.csv
```

Writes a UTF-8 CSV with BOM (Excel shows Arabic correctly), sorted by `created_at`. The key needs read access to Firestore, e.g. **Cloud Datastore Viewer** (`roles/datastore.viewer`). Use a separate key from the deploy account and keep it out of the repo (`service-account*.json` is git-ignored). Against the emulator: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia pnpm export`.

If Excel drops the leading `+` of the numbers, import with **Data → From Text/CSV** and set the `whatsapp` column to Text.
