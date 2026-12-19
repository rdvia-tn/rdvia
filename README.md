# Rdvia

AI receptionist for clinics, dentists, beauty salons, garages and gyms in Tunisia: answers WhatsApp messages and phone calls 24/7, books appointments, sends reminders, collects deposits and reduces no-shows.

This is the monorepo for the whole platform. Live today: the waitlist landing page (EN/FR/AR) on Firebase Hosting + Firestore. Built and tested locally (Phases 1-7, not deployed yet): the owner dashboard (agenda, inbox, team, reminder, deposit and call settings), the Cloud Functions command API, the scheduling engine, the WhatsApp webhook with its task queue, the AI receptionist agent, WhatsApp reminders, deposits through Flouci, WhatsApp voice calls answered by a self-hosted Pipecat worker, and the Expo mobile app for owners and staff with push notifications. Phase 6 adds production readiness: Terraform for monitoring, SLOs, alerts, Firestore backups and retention, a staging-first deploy pipeline with smoke tests, rate limiting, runbooks and a privacy register. Phase 7 prepares the pilot: self-service account and business deletion, ownership transfer, a reminder SLO that counts late reminders, deploys through workload identity federation, and a pilot onboarding kit (WhatsApp templates, readiness check, [runbook](docs/runbooks/pilot-onboarding.md)). Phase 8 adds billing: three plans, a 14-day free trial, monthly invoices paid online through Flouci or by bank transfer, cash or cheque recorded by Rdvia operators ([billing payments runbook](docs/runbooks/billing-payments.md)), and the assistant paused after a 7-day grace period (see [docs/architecture.md](docs/architecture.md)). Rdvia operators also see every business and account, and can open a business for an hour to help its team, recorded in its audit log ([ADR-0022](docs/adr/0022-support-access.md)). The dashboard's bell shows every booking and team change to the whole team, the rest of what changes in the business to its owner, and account requests, new businesses and waitlist sign-ups to super admins ([ADR-0024](docs/adr/0024-in-app-notifications.md)). Until the staging project exists, the dashboard is also deployed to the production project for testing (`docs/adr/0016-interim-test-environment.md`, `docs/runbooks/test-environment.md`), at `/app/` of the landing page's address (`docs/adr/0018-one-address.md`).

## Layout

```
apps/landing/         static waitlist page (vanilla, no build step)          → apps/landing/README.md
apps/dashboard/       owner dashboard: React + Vite + Tailwind, en/fr/ar RTL → apps/dashboard/README.md
apps/mobile/          owner and staff app: Expo SDK 58, today's agenda, inbox, replies, push → apps/mobile/README.md
services/functions/   Cloud Functions (Node 24, europe-west1): `api`, `health`, `whatsappWebhook`, `processInbound`, `voiceAgent`, … → services/functions/README.md
services/voice/       voice worker: Python 3.13 + Pipecat, WhatsApp calls (WebRTC), STT/TTS → services/voice/README.md
packages/shared/      domain constants, zod schemas, record shapes, command API
packages/scheduling/  pure availability and booking engine (timezone-aware)
packages/channels/    ChannelProvider + WhatsApp Cloud API adapter, PushProvider + Expo Push adapter → packages/channels/README.md
packages/agent/       receptionist agent: prompt, tools, loop, Claude adapter, evals → packages/agent/README.md
packages/payments/    PaymentProvider + Flouci adapter
packages/i18n/        dashboard and mobile translations (en, fr, ar)
infra/                Firestore rules + tests, indexes, emulator, export and smoke-test scripts → infra/README.md
infra/terraform/      monitoring, SLOs, alerts, Firestore PITR/backups/TTL, budget → infra/terraform/README.md
docs/                 architecture.md, adr/ (MADR), runbooks/ (restore, alerts), privacy/ (processing register), voice-deploy.md
firebase.json         Firebase CLI config (hosting targets, firestore, functions, emulators)
```

## Prerequisites

- Node 24.12+ (`.nvmrc`; `engine-strict` is on)
- pnpm 10 (`corepack enable` picks the version from `package.json` → `packageManager`)
- Java 21+ for the Firestore emulator
- [uv](https://docs.astral.sh/uv/) 0.11+ for the voice worker (it installs Python 3.13 from `services/voice/pyproject.toml`)
- Terraform 1.17.3 for `infra/terraform` (only to change or check it; CI installs it)

## Team setup

New on the team? Do these in order. You are done when `pnpm dev` and `pnpm test` both pass on your machine.

### 1. Access

- Accept the `rdvia-tn` org invite (write access to `rdvia-tn/rdvia`).
- Ask the lead to add you to the project board **Rdvia — Pilot readiness**.
- Read [`CONTRIBUTING.md`](CONTRIBUTING.md): board flow, issue templates, branches, definition of done.

### 2. Toolchain

Node 24.12+ (reads `.nvmrc`):

```bash
nvm install && nvm use
```

pnpm 10 (version pinned in `package.json` → `packageManager`):

```bash
corepack enable
```

Java 21+ for the Firestore emulator. The emulator runs the `java` on your `PATH`, so setting `JAVA_HOME` alone is not enough. On Ubuntu/Debian:

```bash
sudo apt install -y openjdk-21-jdk
```

```bash
sudo update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java
```

If `java -version` still shows an older version, something ahead of `/usr/bin/java` in your `PATH` wins: `which -a java` shows what it is. Usually a line like `export PATH=$JAVA_HOME/bin:$PATH` in `~/.bashrc` with `JAVA_HOME` on an older JDK. Point that `JAVA_HOME` at `/usr/lib/jvm/java-21-openjdk-amd64`, then open a new terminal.

[uv](https://docs.astral.sh/uv/) 0.11+ for the voice worker (older installs: `uv self update`). Terraform 1.17.3 only if you work on `infra/terraform`.

Check everything at once:

```bash
node -v && pnpm -v && java -version && uv --version && terraform version
```

### 3. First run

```bash
pnpm install
```

```bash
pnpm dev
```

Dashboard http://127.0.0.1:5173/app/, landing http://127.0.0.1:5000, Emulator UI http://127.0.0.1:4000. Stop it, then:

```bash
pnpm test
```

- `pnpm install` warns "Ignored build scripts: esbuild": expected, the build still works.
- Mobile app: needs a development build on a phone or emulator ([apps/mobile/README.md](apps/mobile/README.md)).
- Voice worker: [services/voice/README.md](services/voice/README.md).

When both pass, comment on the team setup issue with your OS and the version check output.

### 4. Lead: when someone joins

1. Add their GitHub login to their role under `team:` in [`scripts/github-project/tasks.yaml`](scripts/github-project/tasks.yaml).
2. Replace the lead fallback for their role in [`.github/CODEOWNERS`](.github/CODEOWNERS).
3. Re-run the board script to assign their issues ([scripts/github-project/README.md](scripts/github-project/README.md)): `pnpm github-project --dry-run`, then `pnpm github-project`.

## Commands

```bash
pnpm install
```

| Command                                              | What                                                                                                                                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                           | Emulators (incl. Cloud Tasks) + functions watcher + dashboard + mock WhatsApp Graph API, Flouci and Expo Push: dashboard http://127.0.0.1:5173/app/, landing http://127.0.0.1:5000, Emulator UI http://127.0.0.1:4000 |
| `pnpm test`                                          | All tests (Vitest per package, functions integration and Firestore rules on the emulators)                                                                                                                            |
| `pnpm test:rules`                                    | Firestore rules tests only                                                                                                                                                                                            |
| `pnpm lint`                                          | ESLint                                                                                                                                                                                                                |
| `pnpm typecheck`                                     | `tsc --noEmit` per TS package                                                                                                                                                                                         |
| `pnpm check`                                         | Landing checks (JS syntax, htmlhint, i18n keys) + infra script syntax                                                                                                                                                 |
| `pnpm build`                                         | Build packages, the functions bundle, the dashboard and the mobile bundles                                                                                                                                            |
| `pnpm format` / `pnpm format:check`                  | Prettier                                                                                                                                                                                                              |
| `pnpm export out.csv`                                | Export waitlist sign-ups (see `infra/README.md`)                                                                                                                                                                      |
| `pnpm --filter @rdvia/infra smoke -- --project <id>` | Read-only smoke tests of a deployed environment                                                                                                                                                                       |

Run one package: `pnpm --filter @rdvia/shared test`. The mobile app runs on a phone or emulator through a development build: `pnpm --filter @rdvia/mobile dev` (apps/mobile/README.md). The voice worker's `lint`, `typecheck` and `test` run through uv (`pnpm --filter @rdvia/voice test`).

## CI/CD

- `.github/workflows/ci.yml` (reusable): `pnpm install --frozen-lockfile`, `uv sync --locked` for the voice worker, `prettier --check`, `turbo run lint typecheck check test build`; Terraform `fmt`, `validate`, `test` (mocked provider); `pnpm audit` (fails on critical).
- `firebase-hosting-pr.yml`: CI on every PR, then a Hosting preview channel of the landing page (7 days).
- `firebase-hosting-merge.yml`: CI on push to `main`, then the landing page live (and Firestore rules, until the production platform pipeline is configured).
- `deploy.yml`: on push to `main`, functions, Firestore rules and indexes, Storage rules and the dashboard to **staging**, then smoke tests; **production** by manual run from `main`, behind the `production` environment. Off until `FUNCTIONS_STAGING_PROJECT_ID` / `FUNCTIONS_PROD_PROJECT_ID` are set.
- `terraform.yml`: by hand, plan (and optionally apply) `infra/terraform` for one environment through workload identity federation. Off until `GCP_WIF_PROVIDER` and `TF_STATE_BUCKET` are set.
- Dependabot (`.github/dependabot.yml`): weekly npm and uv, monthly Actions and Terraform.

- `voice-image.yml`: on push to `main` (changes under `services/voice/`), CI then build and push the voice worker image. Off until the `VOICE_IMAGE` repository variable is set.
- `mobile-build.yml`: by hand (workflow_dispatch), CI then queue an EAS build of the mobile app (profile and platform as inputs). Off until the `EAS_PROJECT_ID` repository variable and the `EXPO_TOKEN` secret are set.

Deploy settings, service account roles and secrets: [infra/README.md](infra/README.md). Voice worker: [docs/voice-deploy.md](docs/voice-deploy.md).

## Docs

- [Architecture](docs/architecture.md): context diagram, data model, SLOs, environments
- [ADRs](docs/adr/): tooling, Firebase backend, provider interfaces, functions runtime and command API, data model and tenancy, WhatsApp messaging pipeline, receptionist agent, reminders, deposits, voice calls, mobile app and push, production readiness, pilot launch, billing
- [Runbooks](docs/runbooks/): restoring Firestore data, responding to alerts
- [Privacy processing register](docs/privacy/processing-register.md) (draft, for legal review)
- [CLAUDE.md](CLAUDE.md): conventions for contributors and AI agents
