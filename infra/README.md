# infra

Firebase configuration and tooling for the Rdvia monorepo (workspace package `@rdvia/infra`). `firebase.json` and `.firebaserc` stay at the repo root (ADR-0003); everything else lives here.

## Files

- `firestore.rules`: Firestore security rules, deny by default: `waitlist` create-only from the landing page; members of a business read its documents under `businesses/{businessId}` (owners only for `auditLog`, nobody for `slotLocks`); no client writes there (writes go through the `api` function, ADR-0006)
- `firestore.indexes.json`: composite indexes
- `tests/waitlist.rules.test.mjs`, `tests/tenant.rules.test.mjs`: rules tests for every collection on the Firestore emulator (Vitest)
- `scripts/dev-config.mjs`: writes `firebase.dev.json` (git-ignored) for `pnpm dev`: `firebase.json` + the local emulators (Firestore, Auth, Functions) in each Hosting site's CSP
- `scripts/export-waitlist.mjs`: export `waitlist` to CSV
- `scripts/link-whatsapp-number.mjs`: connect a WhatsApp phone number id to a business (routing for the webhook)
- `package.json`: pins `firebase-tools`, `firebase-admin`, `firebase` and `@firebase/rules-unit-testing`

## Commands (from the repo root)

```bash
pnpm dev          # functions watcher + emulators + dashboard dev server (see below)
pnpm test:rules   # rules tests (starts the Firestore emulator; needs Java 21+)
```

| Emulator / server  | URL                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| Emulator UI        | http://127.0.0.1:4000                                                                                 |
| Hosting: landing   | http://127.0.0.1:5000                                                                                 |
| Hosting: dashboard | http://127.0.0.1:5005 (serves `apps/dashboard/dist`: `pnpm --filter @rdvia/dashboard build:emulator`) |
| Dashboard (Vite)   | http://127.0.0.1:5173                                                                                 |
| Functions          | http://127.0.0.1:5001/demo-rdvia/europe-west1/{api,health,whatsappWebhook,flouciWebhook,…}            |
| Firestore / Auth   | 127.0.0.1:8080 / 127.0.0.1:9099                                                                       |
| Cloud Tasks        | 127.0.0.1:9499 (queues `processInbound`, `processPayment`, `sendReminder`)                            |
| Mock Graph API     | http://127.0.0.1:9988 (`pnpm --filter @rdvia/functions mock:graph`; prints the replies)               |
| Mock Flouci        | http://127.0.0.1:9989 (`pnpm --filter @rdvia/functions mock:flouci`; checkout page with Pay / Fail)   |

The emulators use the `demo-rdvia` project ID, which never touches real Firebase resources.

## Hosting targets

`firebase.json` defines two Hosting targets, mapped to sites in `.firebaserc`:

| Target      | Public dir            | `rdvia-b824f` (prod)         | `demo-rdvia` (emulators) |
| ----------- | --------------------- | ---------------------------- | ------------------------ |
| `landing`   | `apps/landing`        | `rdvia-b824f` (default site) | `demo-rdvia`             |
| `dashboard` | `apps/dashboard/dist` | not mapped yet               | `demo-rdvia-dashboard`   |

The dashboard has no production site yet: creating one (`firebase hosting:sites:create`) and mapping it (`firebase target:apply hosting dashboard <site>`) is a manual, approved step. Until then `firebase deploy --only hosting` fails for prod on purpose; deploy with `--only hosting:landing`.

## Environment variables

The dashboard's build-time variables (`VITE_FIREBASE_*`, `VITE_USE_EMULATORS`) are documented in `apps/dashboard/.env.example`. The functions' parameters are in `services/functions/.env.example` and their secrets in `services/functions/.secret.local.example` (see [WhatsApp setup](#whatsapp-setup-manual-steps)). The scripts use:

| Variable                         | Used by | Value                                                                                                              |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `GOOGLE_APPLICATION_CREDENTIALS` | export  | Path to a service-account key with Firestore read access (never commit it; `service-account*.json` is git-ignored) |
| `FIREBASE_PROJECT_ID`            | export  | Project to read from (else `GOOGLE_CLOUD_PROJECT`, else the key's project)                                         |
| `FIRESTORE_EMULATOR_HOST`        | export  | `127.0.0.1:8080` to read from the emulator instead                                                                 |

`link-whatsapp-number.mjs` uses the same three variables and needs write access; it refuses a real project without `--yes`.

## Deploy (CI/CD)

- `.github/workflows/firebase-hosting-pr.yml`: on every PR, CI (`ci.yml`: format, lint, typecheck, checks, tests incl. Firestore rules, build), then a Hosting **preview channel** of the `landing` target (expires after 7 days, URL posted as a PR comment). Skipped for PRs from forks.
- `.github/workflows/firebase-hosting-merge.yml`: on push to `main` (or manual run), CI, then `firebase deploy --only firestore:rules` and Hosting **live** for the `landing` target only (no dashboard or functions deploy yet).
- Both stamp `?v=__VERSION__` in `apps/landing/index.html`, `script.js` and `firebase-client.js` with the commit SHA, so CSS/JS/SVG can be cached for a year (`immutable`) while `index.html` is `no-cache`.
- Deploy jobs are skipped until `FIREBASE_PROJECT_ID` is set, so the tests still run before then.
- `.github/workflows/deploy-functions.yml`: functions and Firestore indexes, see [Functions deploy](#functions-deploy).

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

### Environments (dev, staging, prod)

Today only prod (`rdvia-b824f`) and the emulators (`demo-rdvia`) exist. Creating the dev and staging projects is a manual, approved step (each needs Blaze for Functions, Cloud Tasks and Cloud Scheduler). Once created:

1. `firebase use --add <dev-project-id> --alias dev` and the same for `staging` (writes `.firebaserc`; commit it).
2. Copy `services/functions/.env.example` to `services/functions/.env.<projectId>` for each project and fill in the values (no secrets; committed). Firebase loads `.env` plus the project-specific file at deploy ([docs](https://firebase.google.com/docs/functions/config-env)).
3. Set the secrets per project: `firebase functions:secrets:set <NAME> --project <projectId>` for each name in `services/functions/.secret.local.example`.
4. Dashboard: one Firebase web app per project; its `VITE_*` values go in CI variables or a git-ignored `.env.<mode>.local`.

### Functions deploy

`.github/workflows/deploy-functions.yml` deploys `functions` and `firestore:indexes`:

- **staging**: on push to `main`, once the repository variable `FUNCTIONS_STAGING_PROJECT_ID` is set;
- **production**: manual run (Actions → Deploy functions → Run workflow → production), once `FUNCTIONS_PROD_PROJECT_ID` is set, from `main` only.

Each job runs in a GitHub environment (`staging`, `production`) that holds its own `FIREBASE_SERVICE_ACCOUNT` secret, so production can require a reviewer (**Settings → Environments → production → Required reviewers**). The job fails early if `services/functions/.env.<projectId>` is missing.

IAM for the functions deploy account: Firebase documents **Cloud Functions Admin** (`roles/cloudfunctions.admin`) plus **Service Account User** (`roles/iam.serviceAccountUser`) ([Firebase IAM permissions](https://firebase.google.com/docs/projects/iam/permissions#functions), [Cloud Functions roles](https://cloud.google.com/functions/docs/reference/iam/roles)), on top of the Service Usage roles above. Those pages do not list the roles for the other resources this deploy touches (Secret Manager secrets, Cloud Scheduler jobs for `sweep`, Cloud Tasks queues, Firestore indexes). Do the **first** functions deploy of each project by hand as an owner (it enables the APIs and creates the queues and the scheduler job), then check in the IAM console which roles the CI account is missing before switching it on. Not verified here: confirm against the Google Cloud docs for each product.

Manual deploy from your machine (after `firebase login`):

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only firestore:rules,hosting:landing --project rdvia-b824f
```

A manual deploy skips the `__VERSION__` stamping; prefer CI.

## Export sign-ups

```bash
GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json FIREBASE_PROJECT_ID=rdvia-b824f pnpm export waitlist.csv
```

Writes a UTF-8 CSV with BOM (Excel shows Arabic correctly), sorted by `created_at`. The key needs read access to Firestore, e.g. **Cloud Datastore Viewer** (`roles/datastore.viewer`). Use a separate key from the deploy account and keep it out of the repo (`service-account*.json` is git-ignored). Against the emulator: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia pnpm export`.

If Excel drops the leading `+` of the numbers, import with **Data → From Text/CSV** and set the `whatsapp` column to Text.

## Local WhatsApp flow

```bash
pnpm dev                                               # emulators (incl. Cloud Tasks) + mock Graph API + dashboard
# create a business in the dashboard, copy its id from the Emulator UI, then:
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia pnpm --filter @rdvia/infra link-whatsapp <businessId> 1234567890 +21670000000
pnpm --filter @rdvia/functions simulate -- --number 1234567890 "Bonjour, un détartrage lundi matin ?"
```

Without an Anthropic key the assistant hands every conversation to the team (offline provider) and the reply appears in the mock Graph output and in `/inbox`. To try the real model locally, put `ANTHROPIC_API_KEY=…` in `services/functions/.secret.local` (git-ignored); each message then costs API usage.

**Deposits locally.** Give a service a deposit in the dashboard and book it through the assistant (real model needed, see above). The link in the reply opens the mock Flouci checkout; **Pay** or **Fail** sends a signed v2 webhook to the emulated `flouciWebhook`, and the appointment turns confirmed (or stays held) in the agenda. The mock signs with `dev-flouci-private`, the dev placeholder of `FLOUCI_PRIVATE_KEY`.

**Reminders and hold expiry** run in the `sweep` scheduled function. The integration tests (`services/functions/test/reminders-payments.test.ts`) call its two jobs directly with a controlled clock; whether the emulator fires the schedule on its own depends on the emulator version ([Emulator Suite docs](https://firebase.google.com/docs/emulator-suite)).

## WhatsApp setup (manual steps)

Nothing below is automated: each step creates resources, costs money or touches production. Confirm the details in Meta's docs, which change often.

1. **Meta app and WhatsApp Business Account.** Create a Meta app with the WhatsApp product, a WABA and a business phone number ([about the platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform)). Note the **phone number id**, the **app secret** and a **system user access token** with `whatsapp_business_messaging`.
2. **Blaze plan and APIs.** Cloud Functions 2nd gen, Cloud Tasks and Secret Manager need the Blaze (pay-as-you-go) plan on the project. This is a billing decision.
3. **Secrets** (Secret Manager; run once per project):
   ```bash
   firebase functions:secrets:set WHATSAPP_APP_SECRET --project <project>
   firebase functions:secrets:set WHATSAPP_VERIFY_TOKEN --project <project>   # any long random string
   firebase functions:secrets:set WHATSAPP_ACCESS_TOKEN --project <project>
   firebase functions:secrets:set ANTHROPIC_API_KEY --project <project>
   ```
4. **Parameters**: copy `services/functions/.env.example` to `services/functions/.env.<project>`; check `WHATSAPP_GRAPH_VERSION` against the [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog/versions).
5. **Deploy the functions and indexes** (prod only with approval): `firebase deploy --only functions,firestore:indexes --project <project>`. The first deploy of a task queue function creates the Cloud Tasks queue. The deploy service account then also needs the Functions, Cloud Tasks and Secret Manager roles listed in the [Firebase docs](https://firebase.google.com/docs/functions/task-functions).
6. **Webhook**: in the Meta app, set the callback URL to the `whatsappWebhook` URL printed by the deploy, the verify token from step 3, and subscribe to the `messages` field ([create a webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)).
7. **Link the number** to the business: `GOOGLE_APPLICATION_CREDENTIALS=… FIREBASE_PROJECT_ID=<project> pnpm --filter @rdvia/infra link-whatsapp <businessId> <phoneNumberId> <+216…> --yes`.
8. **Retention**: create TTL policies on the `expireAt` field for the `messages` collection group, `webhookEvents` and `providerMessages` ([TTL docs](https://firebase.google.com/docs/firestore/ttl)), e.g. `gcloud firestore fields ttls update expireAt --collection-group=messages --enable-ttl --project <project>`.
9. **Monitoring**: alert on log entries `inbound processing failed` with `last=true` and on new `deadLetters` documents.

## Reminders and deposits setup (manual steps)

1. **Reminder template.** In WhatsApp Manager create the template `appointment_reminder` (or set `REMINDER_TEMPLATE`) in French (`fr`), Arabic (`ar`) and English (`en`), category utility, with five body variables: `{{1}}` client name, `{{2}}` business name, `{{3}}` service, `{{4}}` day (e.g. "lundi 7 décembre"), `{{5}}` time ("09:00"). It must not be promotional. Meta reviews and categorises it ([message templates](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates)). Until it is approved, sends fail and reminders end as `failed` (visible in Firestore).
2. **Flouci app.** Create an app in the Flouci dashboard (test keys first). Then per project:
   ```bash
   firebase functions:secrets:set FLOUCI_PUBLIC_KEY --project <project>
   firebase functions:secrets:set FLOUCI_PRIVATE_KEY --project <project>
   ```
   and in `services/functions/.env.<project>`: `PAYMENT_WEBHOOK_URL` (the deployed `flouciWebhook` URL), `PAYMENT_SUCCESS_URL` / `PAYMENT_FAIL_URL` (dashboard `/paid` and `/payment-failed`). Empty URLs keep deposits off. API reference: [docs.flouci.com](https://docs.flouci.com).
3. **Indexes and TTL.** `firebase deploy --only firestore:indexes` creates the collection-group indexes the sweep needs (`reminders: status, dueAt`; `appointments: status, deposit.holdUntil`). Add a TTL policy on `expireAt` for `paymentEvents`: `gcloud firestore fields ttls update expireAt --collection-group=paymentEvents --enable-ttl --project <project>`.
4. **Cloud Scheduler.** Deploying `sweep` creates one Cloud Scheduler job (billed per job beyond the free allowance: [pricing](https://cloud.google.com/scheduler/pricing)).
5. **App Check (dashboard).** Register the dashboard web app with the reCAPTCHA Enterprise provider ([guide](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)), set `VITE_APPCHECK_SITE_KEY` for its build, watch the App Check metrics, then set `APPCHECK_ENFORCE=true` in `services/functions/.env.<project>` and redeploy.
6. **Monitoring**: alert on log entries `reminder failed`, `payment amount mismatch`, `payment task failed` and on `deadLetters` from `sendReminder` / `processPayment`.

## Voice calls setup (manual steps)

WhatsApp calls (ADR-0011) need the voice worker on a VM and Meta's Calling API turned on. The full runbook, with commands, is [docs/voice-deploy.md](../docs/voice-deploy.md). In short:

1. **Secret first.** Create `VOICE_SHARED_SECRET` before the next functions deploy: `whatsappWebhook` and `voiceAgent` declare it.
2. **Parameters.** `VOICE_WORKER_URL`, `RECORDINGS_BUCKET` (empty: never record) and `VOICE_MIN_INSTANCES` in `services/functions/.env.<project>`.
3. **Deploy.** `firebase deploy --only functions,firestore:indexes,storage` (calls index, Storage rules). Add TTL on `expireAt` for `calls` and `voiceCalls`.
4. **Recordings.** EU bucket, 90-day lifecycle. The functions account signs URLs (Token Creator on itself). Check with the INPDP before recording real clients.
5. **Worker.** Image in Artifact Registry, VM with a static IP, Caddy for TLS, UDP open for media.
6. **Meta.** Subscribe to the `calls` webhook field and enable calling on the number ([call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings)).
7. **Monitoring.** Uptime check on the worker's `/health`, plus log alerts on `voice call failed`, `voice forward failed` and `call refused: worker full`.

## Push notifications and mobile app setup (manual steps)

Pushes to the owner app go through the Expo Push Service (ADR-0012). Nothing is sent until devices register from the app.

1. **Secret first.** Create `EXPO_ACCESS_TOKEN` before the next functions deploy (`sendPush` and `sweep` declare it): an Expo access token with push security turned on for the project ([push security](https://docs.expo.dev/push-notifications/sending-notifications/#additional-security)). `firebase functions:secrets:set EXPO_ACCESS_TOKEN --project <project>`.
2. **Deploy.** `firebase deploy --only functions` adds `pushOnAttention`, `pushOnBooking` (Firestore triggers, which run through Eventarc: the first deploy may ask to enable its APIs, see [Firestore triggers](https://firebase.google.com/docs/functions/firestore-events)) and `sendPush` (Cloud Tasks). Add TTL on `expireAt` for `pushEvents` and `pushTickets`: `gcloud firestore fields ttls update expireAt --collection-group=pushEvents --enable-ttl --project <project>` (same for `pushTickets`).
3. **Expo project.** Create the project on expo.dev; its id goes in `EAS_PROJECT_ID` (EAS environment variables and the GitHub repository variable). Set the `EXPO_PUBLIC_FIREBASE_*` values of the project's web app as EAS environment variables per environment.
4. **Credentials.** Android: upload the FCM V1 service account key in EAS ([guide](https://docs.expo.dev/push-notifications/fcm-credentials/)). iOS: an Apple Developer account, then let `eas build` create the push key ([setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)).
5. **Builds.** `EXPO_TOKEN` secret in GitHub, then run `mobile-build.yml` (or `eas build` locally). Store listings and `eas submit` stay manual.
6. **App Check.** The app uses the Firebase JS SDK, which has no App Check provider on React Native. Keep `APPCHECK_ENFORCE=false` on `api` while the app is in use, or add a native App Check provider first (open question in ADR-0012).
7. **Monitoring.** Alert on log entries `push task failed` and on `deadLetters` from `sendPush`; watch `push receipt error` warnings.
