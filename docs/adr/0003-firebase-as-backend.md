---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Firebase / Google Cloud as the backend

## Context and problem statement

Rdvia needs authentication for business owners and staff, a multi-tenant database, webhook endpoints (WhatsApp, payment gateway), delayed jobs (reminders 24 h and 2 h before an appointment), secret storage and hosting for the landing page and the dashboard. The team is small and SRE-minded: we want managed services, infrastructure as config, per-environment isolation and low idle cost. The landing page already runs on Firebase Hosting + Firestore (`rdvia-b824f`, Firestore in `europe-west1`).

## Decision drivers

- Low operational load and scale-to-zero cost while customer count is small.
- Tenant isolation enforceable at two layers (database rules and server code).
- Realtime updates for the dashboard agenda and inbox.
- Local development and tests without cloud access (emulators).
- Latency to Tunisia and to Meta / payment gateway webhooks.
- Personal data regulation in Tunisia (see risks).

## Considered options

- Firebase + Google Cloud serverless (Auth, Firestore, Cloud Functions 2nd gen, Cloud Tasks, Cloud Scheduler, Secret Manager, Hosting)
- Supabase (Postgres, Auth, Edge Functions)
- Self-managed API (for example NestJS on Cloud Run) + Cloud SQL Postgres

## Decision outcome

Chosen option: **Firebase + Google Cloud serverless**, already in use and covering every need with managed services and an emulator suite.

| Need                             | Service                                                                                          | Notes                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner / staff login              | Firebase Authentication                                                                          | Roles and `businessId` membership as custom claims, mirrored in `members` docs (claims are a cache, Firestore is the source of truth).                                                               |
| Data                             | Cloud Firestore, `(default)` database, `europe-west1`                                            | Location is fixed once the database exists: `rdvia-b824f` (staging) is in `eur3`, Europe multi-region, a new project gets `europe-west1`. Every tenant document lives under or carries `businessId`. |
| Webhooks, agent, domain commands | Cloud Functions 2nd gen, `europe-west1`                                                          | Same region as Firestore, or one of the regions of `eur3`. Webhooks ack fast and hand work to a queue (SLO: ack < 2 s p95).                                                                          |
| Reminders, retries               | Cloud Tasks (per-appointment tasks, retry with backoff) + Cloud Scheduler (sweeps, housekeeping) | Dead-letter handling designed in Phase 3.                                                                                                                                                            |
| API keys (Meta, gateway, LLM)    | Secret Manager via Functions secret params                                                       | Never in the repo or in env files.                                                                                                                                                                   |
| Web                              | Firebase Hosting, multi-site: `landing` and `dashboard` targets                                  | Targets added in Phase 1.                                                                                                                                                                            |
| Abuse protection                 | App Check (already on the landing)                                                               | Extend to the dashboard.                                                                                                                                                                             |

**Environments:** one Firebase project per environment: `dev`, `staging`, `prod`, plus `demo-*` project IDs for the emulators (never touch real resources). Creating the dev and staging projects needs the owner's approval. Whether `rdvia-b824f` becomes `prod` is decided then.

**Repo layout:** `firebase.json` and `.firebaserc` stay at the **repo root**; rules, indexes, rules tests and scripts live in `infra/`. The Firebase CLI treats the folder holding `firebase.json` as the project root and resolves `hosting.public`, `functions.source` and `firestore.rules` relative to it, and `FirebaseExtended/action-hosting-deploy` looks for it at the repo root by default. Keeping it at the root avoids `--config` / `entryPoint` flags in every command and workflow.

### Consequences

- Good, because there are no servers to patch, cost scales with usage, and the emulator suite gives us rules tests and local end-to-end runs in CI.
- Good, because Firestore listeners give the dashboard live agenda and inbox updates without extra infrastructure.
- Bad, because Firestore has no relational constraints. Double booking must be prevented in code: bookings are written in a **transaction** that also creates deterministic slot-lock documents (one per resource and time unit), so two concurrent bookings of the same slot conflict. Designed and tested in Phase 1 (`packages/scheduling` stays pure; the lock lives in the functions layer).
- Bad, because analytics queries (no-show rate, bookings by channel) are awkward in Firestore. Start with counters maintained on write; consider the BigQuery export later.
- Bad, because of vendor lock-in. Mitigation: domain logic lives in pure TypeScript packages with no Firebase imports; Firebase is confined to `services/functions`, `apps/dashboard` data hooks and `infra`.
- Neutral: Cloud Functions, Cloud Tasks and App Check with reCAPTCHA Enterprise need the Blaze plan (the project already uses it for App Check). Budget alerts are a manual step per project.

### Risks to resolve before real client data

- **Data protection (Organic Law 2004-63, INPDP).** The law regulates processing of personal data and restricts transferring it outside Tunisia; such transfers generally need authorisation from the INPDP. Firestore in `europe-west1` and an LLM API hosted outside Tunisia are both transfers. **This needs confirmation by a lawyer or the INPDP before onboarding real clients**, along with any required declaration of processing. Design measures regardless of the answer: data minimisation (no medical details, only a reason category), consent records, per-client export and deletion, retention limits, and an audit log.
- **Cloud Functions runtime and packaging** with pnpm workspaces (see ADR-0002). Decided in ADR-0005.

### Confirmation

- `infra/firestore.rules` is deny-by-default and every collection has emulator tests in CI.
- All Firebase resources are declared in `firebase.json` / `infra/` and deployed by CI, not by hand.

## Pros and cons of the options

### Supabase

- Good, because Postgres gives relational constraints (exclusion constraints make double booking impossible at the database level) and SQL reporting.
- Bad, because a second platform next to the existing Firebase setup, and the delayed-job and queue story (reminders with retries) is weaker than Cloud Tasks.

### Self-managed API + Cloud SQL

- Good, because full control and portable.
- Bad, because we would own patching, connection pooling, migrations, auth and an always-on database bill from day one. Too much operational surface for the current stage.

## More information

- Firebase docs: [Emulator Suite](https://firebase.google.com/docs/emulator-suite), [Hosting multiple sites](https://firebase.google.com/docs/hosting/multisites), [Cloud Functions locations](https://firebase.google.com/docs/functions/locations), [Cloud Tasks](https://cloud.google.com/tasks/docs).
- INPDP (Instance Nationale de Protection des Données Personnelles) is the Tunisian regulator; link its official site here once confirmed (it was unreachable from the build environment).
