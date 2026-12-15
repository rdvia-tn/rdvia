# Rdvia status report

Audit of `main` at `188b1f0` (merge of PR #14, Phase 7), 2026-12-10. Read-only: nothing was changed, committed or deployed. Measured against phases 0–5 of the build plan; phases 6 and 7 are merged too and noted where relevant.

## 1. Summary

- **Current phase:** all planned phases (0–7) are merged to `main` (PRs #5–#11, #14). Only the waitlist landing page is live. Everything else is built and tested locally but has never been deployed.
- **Health: 🟢 code / 🟡 delivery.** Install, lint, typecheck, all 542 tests, build and format check pass locally, and CI on `main` is green. No TODO/FIXME in the repo, no secrets committed, and every Firestore collection has rules tests.
- **Biggest blocker:** no environment to deploy to. The `deploy.yml`, `terraform.yml`, `voice-image.yml` and `mobile-build.yml` workflows are skipped because no staging project, workload identity federation (WIF) or GitHub variables are set up. Meta/WhatsApp, Flouci and legal (INPDP) setup is also not done. The pilot depends on these manual steps, not on code.
- **Biggest code gap for the pilot:** owners cannot export or delete a client from any UI. The API supports it, but the pilot runbook says it is done "from the dashboard".

## 2. Phase checklist

### Phase 0: monorepo

| Item                                                    | Status | Evidence                                                                                                                                                           | Notes                                                                       |
| ------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Landing moved to `apps/landing` with history kept       | ✅     | `40afdff refactor(landing): move landing page to apps/landing`; `git log --follow apps/landing/index.html` reaches `89efd3c` (first commit)                        |                                                                             |
| Pages workflow + i18n check updated                     | ✅     | GitHub Pages dropped for Firebase Hosting in `d66bee9` (PR #2); `apps/landing/scripts/check-i18n.cjs` runs in `pnpm check` (`apps/landing/package.json`) and in CI | The repo still has a leftover `github-pages` environment in GitHub settings |
| pnpm + Turborepo + TS strict + ESLint/Prettier + Vitest | ✅     | `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`; exact pins, `engine-strict=true` (`.npmrc`)                    | Mobile uses Jest (jest-expo), as documented                                 |
| `packages/shared`                                       | ✅     | `packages/shared/src/*` (8 test files, 80 tests)                                                                                                                   |                                                                             |
| ADRs                                                    | ✅     | `docs/adr/0001`–`0014`, all `accepted`, MADR template `0000`                                                                                                       |                                                                             |
| `architecture.md` with Mermaid                          | ✅     | `docs/architecture.md`: context diagram plus 5 sequence diagrams, data model, SLOs, environments                                                                   |                                                                             |
| README, CLAUDE.md                                       | ✅     | `README.md`, `CLAUDE.md`, `apps/landing/CLAUDE.md`, per-package READMEs                                                                                            |                                                                             |
| CI (lint/typecheck/test/build on PR)                    | ✅     | `.github/workflows/ci.yml` (reusable) called from `firebase-hosting-pr.yml`; also Terraform `fmt`/`validate`/`test` and `pnpm audit`                               | Green on PR #14 and #15 (CI jobs)                                           |
| Landing still deploys unchanged                         | ✅     | `firebase-hosting-merge.yml`; run "Deploy to Firebase (live)" succeeded for `188b1f0` on 2026-12-10                                                                | Still deploys with a JSON service-account key (see §5)                      |

### Phase 1: core

| Item                                     | Status | Evidence                                                                                                                         | Notes                                                                                                                                          |
| ---------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Emulators config                         | ✅     | `firebase.json` (emulators), `infra/scripts/dev-config.mjs`, `pnpm dev`                                                          | Firestore, Auth, Storage, Functions, Cloud Tasks, Hosting                                                                                      |
| `firestore.rules` + tests per collection | ✅     | `infra/firestore.rules` (deny-by-default), `infra/tests/*.rules.test.mjs`                                                        | All 28 collections covered, run on the emulator (§4)                                                                                           |
| Hosting targets                          | 🟡     | `firebase.json` targets `landing` and `dashboard`; `.firebaserc`                                                                 | The `dashboard` target is only mapped for `demo-rdvia`. Staging/prod dashboard sites come from the `DASHBOARD_SITE` variable, which is not set |
| Shared zod schemas                       | ✅     | `packages/shared/src/schemas.ts`, `commands.ts` (29 command types)                                                               |                                                                                                                                                |
| Scheduling engine + tests                | ✅     | `packages/scheduling/src/engine.ts`, `engine.test.ts`: 40 tests, 98.3 % statements                                               | Timezone-aware, `Africa/Tunis`                                                                                                                 |
| Dashboard: auth, onboarding, agenda      | ✅     | `apps/dashboard/src/auth/`, `onboarding/`, `agenda/`, `settings/`, `team/`, `account/`; 69 tests                                 | Built, never deployed                                                                                                                          |
| Waitlist in Firestore                    | ✅     | `waitlist/{e164}`, create-only rule with field validation (`infra/firestore.rules:11-14`), `infra/tests/waitlist.rules.test.mjs` | **Live**                                                                                                                                       |

### Phase 2: WhatsApp + agent

| Item                                     | Status | Evidence                                                                                                                                                                                                                                            | Notes                                                                      |
| ---------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Webhook: verify signature, receive, send | ✅     | `packages/channels/src/adapters/whatsapp-cloud/signature.ts` (HMAC on raw body, constant-time), `services/functions/src/messaging/webhook.ts` (401 before parsing, idempotent `webhookEvents/{sha256(wamid)}`), `outbound.ts`                       | Verify-token GET check is also constant-time                               |
| 24h window / templates model             | ✅     | `packages/shared/src/messaging.ts` (`serviceWindow`, `canSend`), checked in the functions before the adapter is called (ADR-0007)                                                                                                                   |                                                                            |
| Agent tool calling                       | ✅     | `packages/agent/src/tools.ts`: 7 zod-validated tools (`get_business_info`, `check_availability`, `create_booking`, `reschedule_booking`, `cancel_booking`, `request_deposit`, `handoff_to_human`); `services/functions/src/messaging/agentTools.ts` | `businessId` and the client come from the conversation, never from the LLM |
| Language detection                       | ✅     | `packages/agent/src/prompt.ts:10-11` (Derja, Arabizi, MSA, French, English); `client_language` saved on booking                                                                                                                                     | Done by the LLM through the prompt, not by a separate detector             |
| Handoff + inbox                          | ✅     | `handoff_to_human`, `conversation.setMode`/`reply`/`markRead`; `apps/dashboard/src/inbox/InboxPage.tsx`; mobile `app/(tabs)/inbox.tsx`                                                                                                              |                                                                            |
| Eval set                                 | ✅     | `packages/agent/evals/cases.ts`, `run.ts` (`pnpm --filter @rdvia/agent eval`)                                                                                                                                                                       | Not run in this audit: it calls the real model and costs money             |

### Phase 3: reminders, deposits, no-shows

| Item                                         | Status | Evidence                                                                                                                                                                                                            | Notes                                                                                                                                                            |
| -------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud Tasks reminders                        | ✅     | `services/functions/src/domain/reminders.ts`, `sweep` + `sendReminder` (`index.ts`), ADR-0009, template `infra/whatsapp/templates.json`                                                                             | Skips reminders when there is no consent, the appointment moved, etc. The template is not yet approved by Meta                                                   |
| Confirm/cancel by reply                      | 🟡     | Template text says "reply to this message" to cancel or move; the agent's `cancel_booking` / `reschedule_booking` do the work                                                                                       | No quick-reply buttons and no "client confirmed attendance" state: a client who replies "ok" is not recorded as confirmed                                        |
| Payment adapter + signed idempotent webhooks | ✅     | `packages/payments/src/adapters/flouci/webhook.ts` (HMAC over `t.body`, 300 s replay window), `services/functions/src/payments/pipeline.ts` (`paymentEvents/{sha256(event_id)}`, Verify Payment as source of truth) | Flouci API details are taken from docs.flouci.com, cited in the code                                                                                             |
| No-show tracking                             | ✅     | `appointment.setStatus` → `no_show`, client `stats.noShows` / `stats.completed` (`services/functions/src/domain/booking.ts:230`)                                                                                    |                                                                                                                                                                  |
| Stats                                        | 🟡     | Per-client attendance summary only (`apps/dashboard/src/agenda/PaymentDetails.tsx:100-104`)                                                                                                                         | No business-level stats (no-show rate, bookings by channel, AI vs. staff, deposits collected). Planned as "stats"; none exist in the dashboard or the mobile app |

### Phase 4: voice

| Item                | Status | Evidence                                                                                                                                                                                                     | Notes                                                                                            |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Voice ADR + adapter | ✅     | ADR-0011; `services/voice/` (Pipecat, FastAPI, 21 pytest tests, ruff + mypy strict); `services/functions/src/voice/*` (HMAC both ways); `packages/channels` call parsing and actions; `docs/voice-deploy.md` | Never deployed: no VM, no `VOICE_IMAGE`, and the WhatsApp Calling API is not enabled on a number |

### Phase 5: mobile

| Item     | Status | Evidence                                                                                                                                                                                      | Notes                                                                          |
| -------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Expo app | ✅     | `apps/mobile` (Expo SDK 58, Expo Router: agenda, inbox, conversation, appointment, settings, delete account), 24 Jest tests; push via `pushOnAttention`/`pushOnBooking`/`sendPush` (ADR-0012) | `expo export` builds. No EAS build yet (`EAS_PROJECT_ID`/`EXPO_TOKEN` not set) |

### Cross-cutting

| Item                                    | Status | Evidence                                                                                                                                                                            | Notes                                                                                                                                                                         |
| --------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.example` files                    | ✅     | `apps/dashboard/.env.example`, `apps/mobile/.env.example`, `services/functions/.env.example`, `.env.local.example`, `.secret.local.example`, `services/voice/.env.example`          | `apps/dashboard/.env.emulator` is committed on purpose (demo values only)                                                                                                     |
| No secrets in repo                      | ✅     | Pattern scan over tracked files: only the public Firebase web config (`apps/landing/firebase-config.js:5`), which CLAUDE.md allows                                                  | Runtime secrets declared with `defineSecret` (`services/functions/src/index.ts`)                                                                                              |
| Structured logging with correlation IDs | 🟡     | `services/functions/src/log.ts` (JSON, `correlationId`, `businessId`, `conversationId`, no PII); `services/voice/rdvia_voice/log.py`; `src/log-contract.test.ts`                    | Each function invocation creates a new `correlationId`. Task payloads carry only ids (`deps.ts:11-30`), so one message can't be traced across webhook → task with a single id |
| Health endpoint                         | ✅     | `health` function, `services/functions/src/health.ts`; uptime check in `infra/terraform/uptime.tf`                                                                                  | Checks Firestore only                                                                                                                                                         |
| dev/staging/prod config                 | 🟡     | `docs/architecture.md` (Environments), `infra/terraform/envs/*.example`, `deploy.yml` (staging first, then prod)                                                                    | Only `rdvia-b824f` (prod) and `demo-rdvia` exist. No dev or staging project, no `staging` alias in `.firebaserc`                                                              |
| Data export/deletion per client         | 🟡     | `client.export` / `client.delete` (`services/functions/src/handlers/clients.ts`; deletion covers messages, calls, recordings, reminders and webhook events, and anonymises history) | **No UI calls them** (dashboard or mobile). Account and business deletion do have UI (Phase 7)                                                                                |
| Consent recording                       | ✅     | Waitlist `consent == true` enforced by rules; client `consent.whatsapp {granted, at, source}` (`services/functions/src/domain/booking.ts:93`); reminders skip on `no_consent`       |                                                                                                                                                                               |

## 3. Status by package/owner

| Package                  | Status                     | What's missing                                                                                                                                                                           |
| ------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/` + `.github/`    | 🟡 built, mostly gated off | Staging/dev projects, WIF, GitHub variables (only `FIREBASE_PROJECT_ID` is set) and `terraform apply`. The landing deploy still uses a JSON key. PR previews fail on Dependabot PRs (§5) |
| `packages/shared`        | ✅                         | No coverage reporting (`test` script has no `--coverage`)                                                                                                                                |
| `packages/scheduling`    | ✅                         | None                                                                                                                                                                                     |
| `packages/payments`      | ✅                         | Only Flouci. Never run against Flouci's real sandbox (needs an account)                                                                                                                  |
| `packages/agent`         | ✅                         | Evals not run in this audit (paid). No recorded eval baseline in the repo to compare model or prompt changes against                                                                     |
| `packages/channels`      | ✅                         | Never run against the real Graph API (needs a WABA)                                                                                                                                      |
| `apps/dashboard`         | 🟡                         | Client export/delete UI, business stats page; never deployed (no hosting site, App Check site key not set)                                                                               |
| `packages/i18n`          | ✅                         | Strings for any new UI above (en/fr/ar)                                                                                                                                                  |
| `apps/landing`           | ✅ Live                    | Move its deploy to WIF (ADR-0014 follow-up)                                                                                                                                              |
| `services/functions`     | ✅ built, not deployed     | Correlation id across tasks. The App Check enforcement flag is off by default. The bundle is 2.6 MB (esbuild size warning)                                                               |
| `services/voice` (extra) | ✅ built, not deployed     | VM, image registry, Calling API enablement                                                                                                                                               |
| `apps/mobile` (extra)    | ✅ built, not published    | EAS project, store accounts, first build                                                                                                                                                 |

## 4. Quality gates

Run locally on 2026-12-10 with Node 24.22.2 and Java 21.0.13 from local installs. The shell's defaults (Node 22.22.2, Java 17) are below the repo's requirements: with them, `engine-strict` rejects the install and the emulator tests can't run.

| Gate                             | Result             | Details                                                                                                                                            |
| -------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | ✅ pass            | 1,541 packages. Warning: "Ignored build scripts: esbuild@0.28.2"                                                                                   |
| `pnpm lint`                      | ✅ pass            | 18/18 tasks, 0 warnings (includes ruff for the voice worker)                                                                                       |
| `pnpm typecheck`                 | ✅ pass            | 16/16 tasks (includes mypy strict for the voice worker)                                                                                            |
| `pnpm test`                      | ✅ pass            | 17/17 tasks, **542 tests, 0 failures**. The 6 package test tasks Turbo replayed from cache were rerun with `--force`, with the same results        |
| `pnpm build`                     | ✅ pass            | 9/9 tasks: packages, functions bundle (`dist/index.js` 2.6 MB, esbuild size warning), dashboard (Vite), mobile (`expo export` for Android and iOS) |
| `pnpm format:check`              | ✅ pass            |                                                                                                                                                    |
| `terraform test`                 | ⚪ not run locally | Local Terraform is 1.13.3 and the repo pins 1.17.3. The CI job "terraform fmt, validate, test" passed on PR #15 (2026-12-10)                       |
| `uv` (voice)                     | ✅ ran             | Local uv 0.9.17 is below the documented 0.11+, but lint, typecheck and tests still passed                                                          |

Tests per package:

| Package                              |   Tests | Runner                                      |
| ------------------------------------ | ------: | ------------------------------------------- |
| `@rdvia/infra` (rules, smoke, pilot) |     118 | Vitest on the Firestore + Storage emulators |
| `@rdvia/functions` unit              |      27 | Vitest                                      |
| `@rdvia/functions` integration       |      89 | Vitest on the Firestore + Auth emulators    |
| `@rdvia/shared`                      |      80 | Vitest                                      |
| `@rdvia/dashboard`                   |      69 | Vitest                                      |
| `@rdvia/scheduling`                  |      40 | Vitest                                      |
| `@rdvia/channels`                    |      28 | Vitest                                      |
| `@rdvia/agent`                       |      24 | Vitest                                      |
| `@rdvia/mobile`                      |      24 | Jest (jest-expo)                            |
| `@rdvia/voice`                       |      21 | pytest                                      |
| `@rdvia/i18n`                        |      14 | Vitest                                      |
| `@rdvia/payments`                    |       8 | Vitest                                      |
| **Total**                            | **542** |                                             |

Coverage (only these four packages collect it):

| Package      | Statements | Branches | Functions | Lines |
| ------------ | ---------: | -------: | --------: | ----: |
| `agent`      |      100 % |  97.27 % |     100 % | 100 % |
| `channels`   |      100 % |  94.32 % |     100 % | 100 % |
| `payments`   |    98.48 % |  95.18 % |     100 % | 100 % |
| `scheduling` |    98.33 % |  94.11 % |     100 % | 100 % |

No coverage numbers for `shared`, `i18n`, `functions`, `dashboard`, `mobile` or `voice`.

**Firestore rules tests:** they run on the emulator (`firebase emulators:exec --only firestore,storage,auth`, `infra/package.json` `test`; Auth is there for the operator-role script tests). Covered:

- Tenant subcollections, member read and no client writes: `members`, `services`, `staff`, `exceptions`, `clients`, `appointments`, `conversations`, `conversations/*/messages`, `reminders`, `payments`, `calls`.
- Owner-only read: `auditLog`, `invitations`.
- Server-only: `slotLocks`, `conversationKeys`, and the top-level `whatsappNumbers`, `webhookEvents`, `providerMessages`, `deadLetters`, `paymentRefs`, `paymentEvents`, `voiceCalls`, `pushDevices`, `pushEvents`, `pushTickets`, `rateLimits`.
- Also tested: the `businesses` document, create-only `waitlist` with field validation, the catch-all deny, and `storage.rules` (recordings).
- A fixture test fails if a tenant or server-only collection named in the tests is missing from the rules (`infra/tests/tenant.rules.test.mjs`, last test).

**CI on GitHub:** `main` is green ("Deploy to Firebase (live)" for `188b1f0`). `deploy.yml` and `voice-image.yml` were skipped because their variables are unset.

## 5. Problems found

No bugs found in the code paths reviewed (webhooks, payments, rules, deletion, rate limiting). No TODO/FIXME/HACK comments exist. The findings below are gaps and deviations, most severe first.

| #   | Severity                         | Where                                                                                      | Problem                                                                                                                                                                                                                                               |
| --- | -------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Privacy / pilot blocker          | `docs/runbooks/pilot-onboarding.md:105`, `services/functions/src/dispatch.ts:40-41`        | The runbook says the business exports or deletes a client "from the dashboard", but no UI calls `client.export` or `client.delete`. Today a data-subject request needs a developer to call the API                                                    |
| 2   | Privacy / legal                  | `docs/privacy/processing-register.md:1`, `:66-69`; ADR-0003                                | The processing register is a draft. Cross-border transfers (EU hosting; Anthropic, Meta and Expo in the US) and the INPDP declaration are open questions. Both must be settled before real client data is processed                                   |
| 3   | Security (config)                | `services/functions/src/index.ts:55`, `:155`                                               | `APPCHECK_ENFORCE` defaults to `false`, so the `api` callable accepts requests without App Check until someone turns it on per project. It is documented, but easy to forget at go-live                                                               |
| 4   | CI                               | `.github/workflows/firebase-hosting-pr.yml:21`                                             | Dependabot PRs can't read repo secrets, so the preview job fails on every Dependabot PR (PR #15: CI green, `preview` failed with "Input required and not supplied: firebaseServiceAccount"). The condition doesn't exclude `dependabot[bot]`          |
| 5   | Security (deviation, documented) | `.github/workflows/firebase-hosting-merge.yml:41-53`; ADR-0014:48, :100                    | The landing deploy still uses the long-lived `FIREBASE_SERVICE_ACCOUNT` JSON key. Platform deploys use WIF. This is an open ADR-0014 follow-up, and the key needs manual rotation until then                                                          |
| 6   | Observability                    | `services/functions/src/deps.ts:11-30`; `index.ts` (`randomUUID()` per handler)            | A `correlationId` doesn't follow a message from `whatsappWebhook` to `processInbound`/`sendPush`/`processPayment`. Hops can only be joined through `eventId`/`pushId`. This falls short of the "correlationId on every log" rule across a pipeline    |
| 7   | Reliability                      | `services/functions/src/index.ts:366`, `:385`                                              | `pushOnAttention` / `pushOnBooking` catch every error and only log it, so the trigger is never retried. A transient Firestore or Cloud Tasks failure silently drops that push                                                                         |
| 8   | Plan gap                         | `apps/dashboard/src/agenda/PaymentDetails.tsx:100-104`                                     | Phase 3 "stats" only exists as per-client completed/no-show counts. There's no business-level view (no-show rate, AI bookings, deposits)                                                                                                              |
| 9   | Plan gap                         | `infra/whatsapp/templates.json`                                                            | "Confirm by reply" only covers cancel/move through the agent. The reminder has no confirm button and nothing records a client's confirmation                                                                                                          |
| 10  | Latency risk                     | `services/functions/src/messaging/webhook.ts:101`                                          | Call events are forwarded to the voice worker inside the webhook request, before the 200. A slow worker adds directly to the webhook latency SLO (p95 < 2 s)                                                                                          |
| 11  | Ops                              | `services/functions/src/health.ts:11-25`                                                   | `/health` checks only Firestore. Secrets, the task queues and the voice worker aren't checked                                                                                                                                                         |
| 12  | Tooling                          | `pnpm-workspace.yaml:8-14`                                                                 | `pnpm install` warns "Ignored build scripts: esbuild@0.28.2". The build works, but esbuild belongs in `onlyBuiltDependencies` or `ignoredBuiltDependencies` so the decision is explicit                                                               |
| 13  | Tooling                          | `services/functions` build                                                                 | The bundle is 2.6 MB (esbuild size warning), which affects cold starts                                                                                                                                                                                |
| 14  | Tests                            | `packages/shared/package.json:20`, `packages/i18n`, `apps/dashboard`, `services/functions` | No coverage collected for the largest packages. `shared` still has `--passWithNoTests` although it now has tests                                                                                                                                      |
| 15  | Housekeeping                     | GitHub                                                                                     | Open Dependabot PRs #12 (hatchling) and #15 (actions). The npm Dependabot job failed on 2026-12-10, though the cause is benign: a release-age cooldown and "update_not_possible". A leftover `github-pages` environment is still in the repo settings |
| 16  | Local env                        | this machine                                                                               | Defaults are Node 22, Java 17, uv 0.9.17 and Terraform 1.13.3. The repo needs Node 24.12+, Java 21+, uv 0.11+ and Terraform 1.17.3. Use `nvm use` and `JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64`                                                  |

Checked and fine:

- Webhook signatures are verified on the raw body with constant-time compares before parsing. Flouci events also have a 300 s replay window.
- Webhook and payment handling is idempotent on hashed provider ids.
- Firestore rules deny by default. The role comes from the `r` custom claim, and `member.remove` revokes refresh tokens.
- Logs carry no phone numbers or message bodies.
- `client.delete` removes messages, calls, recordings, reminders and webhook events, and anonymises appointments and payments.
- Rate limiting runs in a transaction.

## 6. Next steps

In order, each tagged `[phase][package]`. They are ready to become GitHub issues.

1. **[Ops][infra] Create the staging Firebase project (Blaze) and wire `deploy.yml`.** Set up WIF and the `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `FUNCTIONS_STAGING_PROJECT_ID`, `DASHBOARD_SITE` and `VITE_*` variables, add a `staging` alias to `.firebaserc`, then `terraform apply` for staging. Nothing has been deployed beyond the landing page.
2. **[3/7][dashboard, i18n] Client data page with export and delete.** Call `client.export` (download JSON) and `client.delete` (confirm dialog), owner-only, with en/fr/ar strings. Fixes the runbook mismatch (§5 #1).
3. **[7][docs/privacy] Finish the processing register with counsel.** Settle cross-border transfers and the INPDP declaration before the first pilot business (§5 #2).
4. **[2/3][infra/whatsapp] Link a test WABA number to staging and get `appointment_reminder` approved.** Use `pnpm --filter @rdvia/infra whatsapp-templates -- --waba <id>`, then run the full chat, reminder and deposit flow end to end on staging with `pilot-readiness`.
5. **[3][payments, functions] Run deposits against Flouci's sandbox on staging.** Check that the real webhook signature format and Verify Payment responses match the adapter.
6. **[ci][.github] Skip the Hosting preview for Dependabot PRs and move the landing deploy to WIF** (§5 #4, #5). Then merge or close PRs #12 and #15.
7. **[cross-cutting][functions] Carry `correlationId` in task payloads** (`InboundTask`, `PaymentTask`, `PushTask`, `ReminderTask`) and log it in the task handlers. Let the push triggers retry or dead-letter instead of swallowing errors (§5 #6, #7).
8. **[3][dashboard, functions] Business stats.** Show no-show rate, bookings by channel and by AI vs. staff, and deposits collected per period, read from existing appointment and payment data.
9. **[3][shared, functions, i18n] Reminder confirmation.** Add a confirm quick-reply or the agent recognising "ok/نعم/oui", and record confirmation on the appointment (agenda badge). This needs a template change, so Meta re-review.
10. **[6][functions, infra] Go-live hardening.** Turn on `APPCHECK_ENFORCE` per project once App Check metrics show verified requests, extend `/health`, collect coverage for `shared`, `functions` and `dashboard`, and make the esbuild build-script decision explicit.

## 7. Manual steps waiting on you

- **Firebase/GCP:**
  - Create the staging (and optional dev) project on the Blaze plan with a budget.
  - Enable Cloud Tasks, Cloud Scheduler, Secret Manager, App Check (reCAPTCHA Enterprise site key) and the dashboard Hosting site.
  - Create the Terraform state bucket and run `terraform apply` for staging, then prod.
  - Set up the WIF pool, provider and deploy service accounts.
- **Secrets (Secret Manager, per project):** `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `ANTHROPIC_API_KEY`, `FLOUCI_PUBLIC_KEY`, `FLOUCI_PRIVATE_KEY`, `VOICE_SHARED_SECRET`, `EXPO_ACCESS_TOKEN`.
- **GitHub settings:**
  - Repository variables `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `GCP_TERRAFORM_SA`, `GCP_VOICE_PUSHER_SA`, `FUNCTIONS_STAGING_PROJECT_ID`, `FUNCTIONS_PROD_PROJECT_ID`, `DASHBOARD_SITE`, `VITE_*`, `TF_STATE_BUCKET`, `VOICE_IMAGE`, `EAS_PROJECT_ID`, `EXPO_OWNER`.
  - Secrets `TFVARS` and `EXPO_TOKEN`.
  - A `production` environment with required reviewers.
  - Remove the leftover `github-pages` environment.
- **Meta / WhatsApp:**
  - Business verification and a WhatsApp Business Account.
  - A phone number on the Cloud API (moving a number off the WhatsApp Business app can't be undone).
  - Webhook URL and verify token.
  - `appointment_reminder` template approval in fr, ar and en.
  - Calling API enablement for voice.
- **Flouci:** merchant account, sandbox keys, then production keys; set `PAYMENT_WEBHOOK_URL` and the success/fail URLs.
- **Anthropic:** API key and billing for production, and approval to run the paid agent evals (`pnpm --filter @rdvia/agent eval`).
- **Voice:** a GCE VM and image registry per `docs/voice-deploy.md`, plus `VOICE_WORKER_URL` and `RECORDINGS_BUCKET`.
- **Expo / stores:** EAS project, Apple Developer and Google Play accounts. EAS builds beyond the free quota cost money.
- **Legal:** counsel review of `docs/privacy/processing-register.md` and the INPDP declaration or authorisations.
- **This machine:** switch to Node 24 (`nvm use`), Java 21, uv 0.11+ and Terraform 1.17.3.
