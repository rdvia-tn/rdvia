# Rdvia

AI receptionist for clinics, dentists, beauty salons, garages and gyms in Tunisia: answers WhatsApp messages and phone calls 24/7, books appointments, sends reminders, collects deposits and reduces no-shows.

This is the monorepo for the whole platform. Live today: the waitlist landing page (EN/FR/AR) on Firebase Hosting + Firestore. Built and tested locally (Phases 1-4, not deployed yet): the owner dashboard (agenda, inbox, team, reminder, deposit and call settings), the Cloud Functions command API, the scheduling engine, the WhatsApp webhook with its task queue, the AI receptionist agent, WhatsApp reminders, deposits through Flouci, and WhatsApp voice calls answered by a self-hosted Pipecat worker. The mobile app arrives in a later phase (see [docs/architecture.md](docs/architecture.md)).

## Layout

```
apps/landing/         static waitlist page (vanilla, no build step)          → apps/landing/README.md
apps/dashboard/       owner dashboard: React + Vite + Tailwind, en/fr/ar RTL → apps/dashboard/README.md
services/functions/   Cloud Functions (Node 24, europe-west1): `api`, `health`, `whatsappWebhook`, `processInbound`, `voiceAgent`, … → services/functions/README.md
services/voice/       voice worker: Python 3.13 + Pipecat, WhatsApp calls (WebRTC), STT/TTS → services/voice/README.md
packages/shared/      domain constants, zod schemas, record shapes, command API
packages/scheduling/  pure availability and booking engine (timezone-aware)
packages/channels/    ChannelProvider + WhatsApp Cloud API adapter            → packages/channels/README.md
packages/agent/       receptionist agent: prompt, tools, loop, Claude adapter, evals → packages/agent/README.md
packages/i18n/        dashboard translations (en, fr, ar)
infra/                Firestore rules + tests, indexes, emulator and export scripts → infra/README.md
docs/                 architecture.md, adr/ (MADR), voice-deploy.md (staging runbook)
firebase.json         Firebase CLI config (hosting targets, firestore, functions, emulators)
```

Planned: `apps/mobile`, `packages/payments`.

## Prerequisites

- Node 24.12+ (`.nvmrc`; `engine-strict` is on)
- pnpm 10 (`corepack enable` picks the version from `package.json` → `packageManager`)
- Java 21+ for the Firestore emulator
- [uv](https://docs.astral.sh/uv/) 0.11+ for the voice worker (it installs Python 3.13 from `services/voice/pyproject.toml`)

## Commands

```bash
pnpm install
```

| Command                             | What                                                                                                                                                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | Emulators (incl. Cloud Tasks) + functions watcher + dashboard + mock WhatsApp Graph API + mock Flouci: dashboard http://127.0.0.1:5173, landing http://127.0.0.1:5000, Emulator UI http://127.0.0.1:4000 |
| `pnpm test`                         | All tests (Vitest per package, functions integration and Firestore rules on the emulators)                                                                                                               |
| `pnpm test:rules`                   | Firestore rules tests only                                                                                                                                                                               |
| `pnpm lint`                         | ESLint                                                                                                                                                                                                   |
| `pnpm typecheck`                    | `tsc --noEmit` per TS package                                                                                                                                                                            |
| `pnpm check`                        | Landing checks (JS syntax, htmlhint, i18n keys) + infra script syntax                                                                                                                                    |
| `pnpm build`                        | Build packages, the functions bundle and the dashboard                                                                                                                                                   |
| `pnpm format` / `pnpm format:check` | Prettier                                                                                                                                                                                                 |
| `pnpm export out.csv`               | Export waitlist sign-ups (see `infra/README.md`)                                                                                                                                                         |

Run one package: `pnpm --filter @rdvia/shared test`. The voice worker's `lint`, `typecheck` and `test` run through uv (`pnpm --filter @rdvia/voice test`).

## CI/CD

- `.github/workflows/ci.yml` (reusable): `pnpm install --frozen-lockfile`, `uv sync --locked` for the voice worker, `prettier --check`, `turbo run lint typecheck check test build`.
- `firebase-hosting-pr.yml`: CI on every PR, then a Hosting preview channel of the landing page (7 days).
- `firebase-hosting-merge.yml`: CI on push to `main`, then deploy Firestore rules and the landing page live. The dashboard and functions are not deployed by CI yet.

- `voice-image.yml`: on push to `main` (changes under `services/voice/`), CI then build and push the voice worker image. Off until the `VOICE_IMAGE` repository variable is set.

Deploy settings, service account roles and secrets: [infra/README.md](infra/README.md). Voice worker: [docs/voice-deploy.md](docs/voice-deploy.md).

## Docs

- [Architecture](docs/architecture.md): context diagram, data model, SLOs, environments
- [ADRs](docs/adr/): tooling, Firebase backend, provider interfaces, functions runtime and command API, data model and tenancy, WhatsApp messaging pipeline, receptionist agent
- [CLAUDE.md](CLAUDE.md): conventions for contributors and AI agents
