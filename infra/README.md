# infra

Firebase configuration and tooling for the Rdvia monorepo (workspace package `@rdvia/infra`). `firebase.json` and `.firebaserc` stay at the repo root (ADR-0003); everything else lives here.

## Files

- `firestore.rules`: Firestore security rules, deny by default: `waitlist` create-only from the landing page; members of a business read its documents under `businesses/{businessId}` (owners only for `auditLog`, nobody for `slotLocks`); no client writes there (writes go through the `api` function, ADR-0006)
- `firestore.indexes.json`: composite indexes
- `tests/waitlist.rules.test.mjs`, `tests/tenant.rules.test.mjs`, `tests/storage.rules.test.mjs`: rules tests for every collection on the Firestore emulator (Vitest)
- `scripts/dev-config.mjs`: writes `firebase.dev.json` (git-ignored) for `pnpm dev`: `firebase.json` + the local emulators (Firestore, Auth, Functions) in each Hosting site's CSP (`connect-src`, and the Auth emulator's helper iframe in `frame-src`)
- `scripts/export-waitlist.mjs`: export `waitlist` to CSV
- `scripts/link-whatsapp-number.mjs`: connect a WhatsApp phone number id to a business (routing for the webhook)
- `scripts/smoke.mjs`, `scripts/smoke-checks.mjs`: read-only smoke tests of a deployed environment (`tests/smoke.test.mjs`)
- `whatsapp/templates.json`: the WhatsApp message templates Rdvia sends (fr/ar/en)
- `scripts/whatsapp-templates.mjs`, `scripts/whatsapp-lib.mjs`: template status, and submission of missing ones (`--submit --yes`)
- `scripts/pilot-readiness.mjs`, `scripts/readiness-checks.mjs`: read-only readiness check of one business before the pilot (`tests/pilot.test.mjs`, [runbook](../docs/runbooks/pilot-onboarding.md))
- `terraform/`: monitoring, SLOs, alerts, Firestore PITR, backups and TTL ([README](terraform/README.md), ADR-0013)
- `package.json`: pins `firebase-tools`, `firebase-admin`, `firebase` and `@firebase/rules-unit-testing`

## Commands (from the repo root)

```bash
pnpm dev          # functions watcher + emulators + dashboard dev server (see below)
pnpm test:rules   # rules tests (starts the Firestore emulator; needs Java 21+)
```

| Emulator / server  | URL                                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Emulator UI        | http://127.0.0.1:4000                                                                                                                   |
| Hosting: landing   | http://127.0.0.1:5000                                                                                                                   |
| Hosting: dashboard | http://127.0.0.1:5000/app/ (the built app: `pnpm --filter @rdvia/dashboard build:emulator && pnpm --filter @rdvia/infra assemble-site`) |
| Dashboard (Vite)   | http://127.0.0.1:5173/app/                                                                                                              |
| Functions          | http://127.0.0.1:5001/demo-rdvia/europe-west1/{api,health,whatsappWebhook,flouciWebhook,…}                                              |
| Firestore / Auth   | 127.0.0.1:8080 / 127.0.0.1:9099                                                                                                         |
| Cloud Tasks        | 127.0.0.1:9499 (queues `processInbound`, `processPayment`, `sendReminder`)                                                              |
| Mock Graph API     | http://127.0.0.1:9988 (`pnpm --filter @rdvia/functions mock:graph`; prints the replies)                                                 |
| Mock Flouci        | http://127.0.0.1:9989 (`pnpm --filter @rdvia/functions mock:flouci`; checkout page with Pay / Fail)                                     |

The emulators use the `demo-rdvia` project ID, which never touches real Firebase resources.

## Hosting targets

`firebase.json` defines two Hosting targets, mapped to sites in `.firebaserc`:

| Target               | Public dir                         | `rdvia-b824f` (prod)         | `demo-rdvia` (emulators) |
| -------------------- | ---------------------------------- | ---------------------------- | ------------------------ |
| `landing`            | `apps/landing`                     | `rdvia-b824f` (default site) | `demo-rdvia`             |
| `dashboard-redirect` | `infra/hosting/dashboard-redirect` | `rdvia-dashboard`            | `demo-rdvia-dashboard`   |

One address for the whole product (ADR-0018): the `landing` site serves the landing page at `/` and the dashboard at `/app/`. Before each deploy, `infra/scripts/assemble-site.mjs` copies the dashboard build (`apps/dashboard/dist`, built with `base: "/app/"`) into `apps/landing/app/` (git-ignored). Each part keeps its own Content-Security-Policy: the app's rule matches `^/app(/.*)?$` and the landing page's rule matches every other path, so no path gets both (`tests/hosting-config.test.mjs`). `dashboard-redirect` only sends the first dashboard address (`rdvia-dashboard.web.app/…`) to `/app/…`; `pnpm dev` leaves it out.

Until the staging project exists, `rdvia-b824f` is also the team's test environment (ADR-0016): the landing workflows deploy the dashboard with the landing page (a preview per pull request, live on `main`), built with the `VITE_*` repository variables. Creating the site, turning on sign-in and deploying the functions are manual steps: see [`docs/runbooks/test-environment.md`](../docs/runbooks/test-environment.md). To deploy the site by hand, build and assemble the app first, then `--only hosting:landing`: a deploy without `apps/landing/app/` takes the dashboard offline.

## Environment variables

The dashboard's build-time variables (`VITE_FIREBASE_*`, `VITE_USE_EMULATORS`) are documented in `apps/dashboard/.env.example`. The functions' parameters are in `services/functions/.env.example` and their secrets in `services/functions/.secret.local.example` (see [WhatsApp setup](#whatsapp-setup-manual-steps)). The scripts use:

| Variable                         | Used by | Value                                                                                                              |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `GOOGLE_APPLICATION_CREDENTIALS` | export  | Path to a service-account key with Firestore read access (never commit it; `service-account*.json` is git-ignored) |
| `FIREBASE_PROJECT_ID`            | export  | Project to read from (else `GOOGLE_CLOUD_PROJECT`, else the key's project)                                         |
| `FIRESTORE_EMULATOR_HOST`        | export  | `127.0.0.1:8080` to read from the emulator instead                                                                 |

`link-whatsapp-number.mjs` uses the same three variables and needs write access; it refuses a real project without `--yes`.

## Deploy (CI/CD)

- `.github/workflows/firebase-hosting-pr.yml`: on every PR, CI (`ci.yml`: format, lint, typecheck, checks, tests incl. Firestore rules, build), then a Hosting **preview channel** of the `landing` target, with the dashboard at `/app/` (it expires after 7 days; the URL is posted as a PR comment). Skipped for PRs from forks.
- `.github/workflows/firebase-hosting-merge.yml`: on push to `main` (or manual run), CI, then `firestore:rules` and Hosting **live** for the `landing` target (landing page and dashboard) and the `dashboard-redirect` target, to `FIREBASE_PROJECT_ID`, only while `FUNCTIONS_PROD_PROJECT_ID` is unset (ADR-0016). Once the production pipeline is set up, the rules and the site ship with the functions (below), so production rules and the dashboard never run ahead of production code; the landing page then goes live with each production deploy.
- Both stamp `?v=__VERSION__` in `apps/landing/index.html`, `script.js` and `firebase-client.js` with the commit SHA, so CSS/JS/SVG can be cached for a year (`immutable`) while `index.html` is `no-cache`.
- Deploy jobs are skipped until `FIREBASE_PROJECT_ID` is set, so the tests still run before then.
- `.github/workflows/deploy.yml`: the platform (functions, rules, indexes, Storage rules, dashboard) to staging, then to production on request, with smoke tests. See [Deploy pipeline](#deploy-pipeline).
- `.github/workflows/terraform.yml`: monitoring, SLOs, backups and Firestore settings (`infra/terraform`). Manual: it plans, and applies only when asked. See [infra/terraform/README.md](terraform/README.md).

GitHub settings (**Settings → Secrets and variables → Actions**):

| Kind     | Name                       | Value                                              |
| -------- | -------------------------- | -------------------------------------------------- |
| Secret   | `FIREBASE_SERVICE_ACCOUNT` | the deploy service account's JSON key (whole file) |
| Variable | `FIREBASE_PROJECT_ID`      | your Firebase project ID                           |

The landing workflows still use a JSON key: `FirebaseExtended/action-hosting-deploy` requires one (`firebaseServiceAccount` is `required: true` in its [action.yml](https://github.com/FirebaseExtended/action-hosting-deploy/blob/main/action.yml)) and does not document workload identity federation. Keep that key's account to Hosting only: once `FUNCTIONS_PROD_PROJECT_ID` is set, rules ship from `deploy.yml`, and the landing account no longer needs **Firebase Rules Admin**. Moving the landing to the Firebase CLI with federation is a follow-up (ADR-0014).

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

### Deploy pipeline

`.github/workflows/deploy.yml` (ADR-0013) deploys one project per run:

- `functions`, `firestore:rules`, `firestore:indexes`;
- `storage` when the environment variable `DEPLOY_STORAGE_RULES` is `true`. The default bucket must exist first (Phase 4 setup).
- `hosting:landing` (landing page and dashboard at `/app/`, ADR-0018) when `HOSTING_SITE` is set. The run maps the `landing` target to that site with `firebase target:apply`, so `.firebaserc` needs no entry per project. Set it in `production` when you set `FUNCTIONS_PROD_PROJECT_ID`: from then on the landing workflow no longer deploys the site.

Targets:

- **staging**: on every push to `main`, once the repository variable `FUNCTIONS_STAGING_PROJECT_ID` is set;
- **production**: manual run (Actions → Deploy → Run workflow → production), once `FUNCTIONS_PROD_PROJECT_ID` is set, from `main` only.

After the deploy, `infra/scripts/smoke.mjs` checks the live endpoints. It tries three times, 30 s apart, then fails the run. The checks:

- `/health` answers 200;
- the WhatsApp webhook refuses a wrong verify token and an unsigned POST;
- the payment and voice endpoints refuse unsigned POSTs;
- `api` refuses an anonymous command;
- the dashboard is served with its CSP;
- that CSP allows Google sign-in for this project: Google's script and the auth iframe of `<projectId>.firebaseapp.com` (ADR-0017). A project missing from the dashboard's `frame-src` in `firebase.json` fails here.

The checks write nothing. Run them by hand with `pnpm --filter @rdvia/infra smoke -- --project <projectId>`, or against the emulator with `--base http://127.0.0.1:5001/demo-rdvia/europe-west1`.

**Promotion**:

1. merge to `main`;
2. staging deploys and passes its smoke tests;
3. check staging by hand (dashboard, one simulated WhatsApp conversation);
4. run the workflow for `production`, which a required reviewer approves;
5. production runs the same smoke tests.

**Rollback**: revert the commit on `main`, which redeploys staging, then run production again. Firestore data is not rolled back: see `docs/runbooks/restore.md`.

GitHub settings per environment (**Settings → Environments → staging / production**):

| Kind     | Name                                                                                                                               | Value                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Variable | `GCP_DEPLOY_SA`                                                                                                                    | that project's deploy service account email (no key: see below)                 |
| Variable | `HOSTING_SITE`                                                                                                                     | Hosting site id that serves the landing page and `/app/` (e.g. `rdvia-staging`) |
| Variable | `DEPLOY_STORAGE_RULES`                                                                                                             | `true` once the default Storage bucket exists                                   |
| Variable | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_APPCHECK_SITE_KEY` | the dashboard web app config (public, see `apps/dashboard/.env.example`)        |

Repository variable (**Settings → Secrets and variables → Actions → Variables**): `GCP_WIF_PROVIDER`, the workload identity provider shared with `terraform.yml`.

Also set **required reviewers** on `production`. The job fails early if `services/functions/.env.<projectId>` is missing, or if `VITE_FIREBASE_PROJECT_ID` is not the project being deployed.

**No service-account key** (ADR-0014). The job exchanges GitHub's OIDC token for a short-lived token of `GCP_DEPLOY_SA` through workload identity federation ([google-github-actions/auth](https://github.com/google-github-actions/auth)). The Firebase CLI reads the credentials file the action writes; it supports these credentials from firebase-tools 15.22.3 (the repo pins 15.38.1, see [firebase-tools#10716](https://github.com/firebase/firebase-tools/issues/10716)). Set up once per project, by you:

1. the pool and the GitHub OIDC provider (one for all environments, the same as Terraform's: `infra/terraform/README.md` step 3), restricted with `assertion.repository=='mohamedalibenchiekh/rdvia'`;
2. a deploy service account in each project, with the roles below;
3. `roles/iam.workloadIdentityUser` on that service account for the principal of this repository, as in the [auth README](https://github.com/google-github-actions/auth#workload-identity-federation-through-a-service-account). To stop a staging run from using the production account, restrict that binding to the environment: the provider must map `attribute.environment=assertion.environment`, and the member is `principalSet://iam.googleapis.com/<pool>/attribute.environment/production`. Check the attribute names in [GitHub's OIDC token reference](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect) before you create it;
4. delete the old JSON key of that account and the `FIREBASE_SERVICE_ACCOUNT` secret of the environment.

If the deploy fails with `Failed to authenticate, have you run firebase login?`, rerun with `--debug` to see the real error ([firebase-tools#10726](https://github.com/firebase/firebase-tools/issues/10726)).

IAM for the deploy account:

- Firebase documents **Cloud Functions Admin** (`roles/cloudfunctions.admin`) and **Service Account User** (`roles/iam.serviceAccountUser`) ([Firebase IAM permissions](https://firebase.google.com/docs/projects/iam/permissions#functions), [Cloud Functions roles](https://cloud.google.com/functions/docs/reference/iam/roles)).
- Add the Hosting, Rules and Service Usage roles listed above. Firebase Rules Admin releases both Firestore and Storage rules.
- Those pages do not list the roles for the other resources this deploy touches: Secret Manager secrets, Cloud Scheduler jobs for `sweep`, Cloud Tasks queues and Firestore indexes. Do the **first** deploy of each project by hand as an owner. It enables the APIs and creates the queues and the scheduler job. Then check in the IAM console which roles the CI account is missing before you switch it on.
- Not verified here: confirm against the Google Cloud docs for each product.

Manual deploy from your machine (after `firebase login`):

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only firestore:rules,hosting:landing --project rdvia-b824f
```

A manual deploy skips the `__VERSION__` stamping; prefer CI.

## Operators (billing)

Rdvia operators record subscription payments received outside Rdvia, cancel invoices and extend trials from the dashboard's Operator page (`/operator`, ADR-0015). They also approve new accounts (ADR-0019), see every business and account, and can open a business for an hour to help its team (support access, ADR-0022): the role gives access to every business's client data, so grant it sparingly. `platform-admin` grants, revokes and lists the role; it writes `platformAdmins/{uid}` and the `pa` claim:

```bash
# emulators
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  pnpm --filter @rdvia/infra platform-admin -- grant ops@example.test --project demo-rdvia
# real project (ask first): shows the account, changes nothing
GOOGLE_APPLICATION_CREDENTIALS=… pnpm --filter @rdvia/infra platform-admin -- grant <email> --project <project>
# the same with --yes does it
GOOGLE_APPLICATION_CREDENTIALS=… pnpm --filter @rdvia/infra platform-admin -- grant <email> --project <project> --yes
# who is an operator
GOOGLE_APPLICATION_CREDENTIALS=… pnpm --filter @rdvia/infra platform-admin -- list --project <project>
```

- The project is always named (`--project`, or `FIREBASE_PROJECT_ID`): the command never takes it from the credentials.
- It uses the emulators only when both emulator hosts are set. With one, it refuses: half of a grant would reach the real project.
- The first operator on a project, click by click: `docs/runbooks/billing-payments.md`, section 5.
- From GitHub, with no key on anyone's machine: **Actions → Platform admin → Run workflow** (`.github/workflows/platform-admin.yml`, from `main` only). Pick the environment, the action and the email; leave **confirm** unchecked to see the account first, then run it again checked. The run summary shows the output. Setup, once per environment:
  1. a service account in the project, with **Firebase Authentication Admin** (`roles/firebaseauth.admin`: custom claims, revoke sessions) and **Cloud Datastore User** (`roles/datastore.user`: `platformAdmins`) only. Firestore IAM has no per-collection roles, so this account can read and write every document: keep it out of the deploy account;
  2. `roles/iam.workloadIdentityUser` on it for this repository, through the pool of `GCP_WIF_PROVIDER`, restricted to the environment as for the deploy account ([Deploy pipeline](#deploy-pipeline), step 3);
  3. in the GitHub environment, the variables `GCP_OPERATOR_ADMIN_SA` (that account's email) and `GCP_PROJECT_ID` (shared with `terraform.yml`). While `rdvia-b824f` is the only project (ADR-0016), that is `production` with `GCP_PROJECT_ID=rdvia-b824f`;
  4. required reviewers on `production`. Anyone who can run workflows can otherwise make themselves an operator.
- The logic is in `scripts/platform-admin-lib.mjs`, tested on the emulators (`tests/platform-admin.test.mjs`).

Deploy `infra/firestore.indexes.json` before the sweep runs: invoice issuing queries `businesses` on `subscription.openInvoiceId` + `subscription.coveredUntil`.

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
   firebase functions:secrets:set GEMINI_API_KEY --project <project>      # dev-not-configured unless LLM_PROVIDER=gemini (test only, ADR-0021)
   ```
4. **Parameters**: copy `services/functions/.env.example` to `services/functions/.env.<project>`; check `WHATSAPP_GRAPH_VERSION` against the [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog/versions).
5. **Deploy the functions and indexes** (prod only with approval): `firebase deploy --only functions,firestore:indexes --project <project>`. The first deploy of a task queue function creates the Cloud Tasks queue. The deploy service account then also needs the Functions, Cloud Tasks and Secret Manager roles listed in the [Firebase docs](https://firebase.google.com/docs/functions/task-functions).
6. **Webhook**: in the Meta app, set the callback URL to the `whatsappWebhook` URL printed by the deploy, the verify token from step 3, and subscribe to the `messages` field ([create a webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)).
7. **Link the number** to the business: `GOOGLE_APPLICATION_CREDENTIALS=… FIREBASE_PROJECT_ID=<project> pnpm --filter @rdvia/infra link-whatsapp <businessId> <phoneNumberId> <+216…> --yes`.
8. **Retention**: TTL policies on `expireAt` (`messages`, `webhookEvents`, `providerMessages` and the other retention collections) come from Terraform: `infra/terraform` (`ttl_collection_groups`, [TTL docs](https://firebase.google.com/docs/firestore/ttl)).
9. **Monitoring**: alert on log entries `inbound processing failed` with `last=true` and on new `deadLetters` documents.

## Reminders and deposits setup (manual steps)

1. **Reminder template.** `appointment_reminder` (or `REMINDER_TEMPLATE`) in French (`fr`), Arabic (`ar`) and English (`en`), category utility, five body variables: `{{1}}` client name, `{{2}}` business name, `{{3}}` service, `{{4}}` day (e.g. "lundi 7 décembre"), `{{5}}` time ("09:00"). The texts are in `whatsapp/templates.json`; check and submit them with `WHATSAPP_ACCESS_TOKEN=… pnpm --filter @rdvia/infra whatsapp-templates -- --waba <WABA id> [--submit --yes]` ([runbook](../docs/runbooks/pilot-onboarding.md#2-message-templates-once-per-waba), [message templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview)). Until it is approved, sends fail and reminders end as `failed` (visible in Firestore).
2. **Flouci app.** Create an app in the Flouci dashboard (test keys first). Then per project:
   ```bash
   firebase functions:secrets:set FLOUCI_PUBLIC_KEY --project <project>
   firebase functions:secrets:set FLOUCI_PRIVATE_KEY --project <project>
   ```
   and in `services/functions/.env.<project>`: `PAYMENT_WEBHOOK_URL` (the deployed `flouciWebhook` URL), `PAYMENT_SUCCESS_URL` / `PAYMENT_FAIL_URL` (dashboard `/app/paid` and `/app/payment-failed`). Empty URLs keep deposits off. API reference: [docs.flouci.com](https://docs.flouci.com).
3. **Indexes and TTL.** `firebase deploy --only firestore:indexes` creates the collection-group indexes the sweep needs (`reminders: status, dueAt`; `appointments: status, deposit.holdUntil`). The TTL policy on `expireAt` for `paymentEvents` comes from Terraform (`infra/terraform`).
4. **Cloud Scheduler.** Deploying `sweep` creates one Cloud Scheduler job (billed per job beyond the free allowance: [pricing](https://cloud.google.com/scheduler/pricing)).
5. **App Check (dashboard).** Register the dashboard web app with the reCAPTCHA Enterprise provider ([guide](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)), set `VITE_APPCHECK_SITE_KEY` for its build, watch the App Check metrics, then set `APPCHECK_ENFORCE=true` in `services/functions/.env.<project>` and redeploy.
6. **Monitoring**: alert on log entries `reminder failed`, `payment amount mismatch`, `payment task failed`, `invoice payment not applied` and on `deadLetters` from `sendReminder` / `processPayment`.
7. **Billing online.** The same Flouci app takes owners' invoice payments (ADR-0015); they return to `/billing` on the `PAYMENT_SUCCESS_URL` host. Step by step, with tests: [billing payments runbook](../docs/runbooks/billing-payments.md).

## Voice calls setup (manual steps)

WhatsApp calls (ADR-0011) need the voice worker on a VM and Meta's Calling API turned on. The full runbook, with commands, is [docs/voice-deploy.md](../docs/voice-deploy.md). In short:

1. **Secret first.** Create `VOICE_SHARED_SECRET` before the next functions deploy: `whatsappWebhook` and `voiceAgent` declare it.
2. **Parameters.** `VOICE_WORKER_URL`, `RECORDINGS_BUCKET` (empty: never record) and `VOICE_MIN_INSTANCES` in `services/functions/.env.<project>`.
3. **Deploy.** `firebase deploy --only functions,firestore:indexes,storage` (calls index, Storage rules). TTL on `expireAt` for `calls` and `voiceCalls` comes from Terraform.
4. **Recordings.** EU bucket, 90-day lifecycle. The functions account signs URLs (Token Creator on itself). Check with the INPDP before recording real clients.
5. **Worker.** Image in Artifact Registry, VM with a static IP, Caddy for TLS, UDP open for media.
6. **Meta.** Subscribe to the `calls` webhook field and enable calling on the number ([call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings)).
7. **Monitoring.** Uptime check on the worker's `/health`, plus log alerts on `voice call failed`, `voice forward failed` and `call refused: worker full`.

## Push notifications and mobile app setup (manual steps)

Pushes to the owner app go through the Expo Push Service (ADR-0012). Nothing is sent until devices register from the app.

1. **Secret first.** Create `EXPO_ACCESS_TOKEN` before the next functions deploy (`sendPush` and `sweep` declare it): an Expo access token with push security turned on for the project ([push security](https://docs.expo.dev/push-notifications/sending-notifications/#additional-security)). `firebase functions:secrets:set EXPO_ACCESS_TOKEN --project <project>`.
2. **Deploy.** `firebase deploy --only functions` adds `pushOnAttention`, `pushOnBooking` (Firestore triggers, which run through Eventarc: the first deploy may ask to enable its APIs, see [Firestore triggers](https://firebase.google.com/docs/functions/firestore-events)) and `sendPush` (Cloud Tasks). TTL on `expireAt` for `pushEvents` and `pushTickets` comes from Terraform.
3. **Expo project.** Create the project on expo.dev; its id goes in `EAS_PROJECT_ID` (EAS environment variables and the GitHub repository variable). Set the `EXPO_PUBLIC_FIREBASE_*` values of the project's web app as EAS environment variables per environment.
4. **Credentials.** Android: upload the FCM V1 service account key in EAS ([guide](https://docs.expo.dev/push-notifications/fcm-credentials/)). iOS: an Apple Developer account, then let `eas build` create the push key ([setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)).
5. **Builds.** `EXPO_TOKEN` secret in GitHub, then run `mobile-build.yml` (or `eas build` locally). Store listings and `eas submit` stay manual.
6. **App Check.** The app uses the Firebase JS SDK, which has no App Check provider on React Native. Keep `APPCHECK_ENFORCE=false` on `api` while the app is in use, or add a native App Check provider first (open question in ADR-0012).
7. **Monitoring.** Alert on log entries `push task failed` and on `deadLetters` from `sendPush`; watch `push receipt error` warnings.
