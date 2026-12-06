# Rdvia

AI receptionist for clinics, dentists, beauty salons, garages and gyms in Tunisia: answers WhatsApp messages and phone calls 24/7, books appointments, sends reminders, collects deposits and reduces no-shows.

This is the monorepo for the whole platform. Today it ships the waitlist landing page (EN/FR/AR) on Firebase Hosting + Firestore; the dashboard, Cloud Functions and AI agent arrive phase by phase (see [docs/architecture.md](docs/architecture.md)).

## Layout

```
apps/landing/      static waitlist page (vanilla, no build step)  → apps/landing/README.md
packages/shared/   domain types and schemas (empty until Phase 1)
infra/             Firestore rules + tests, indexes, emulator and export scripts → infra/README.md
docs/              architecture.md, adr/ (MADR)
firebase.json      Firebase CLI config (hosting, firestore, emulators)
```

Planned: `apps/dashboard`, `apps/mobile`, `services/functions`, `packages/{scheduling,agent,channels,payments,i18n}`.

## Prerequisites

- Node 24.12+ (`.nvmrc`; `engine-strict` is on)
- pnpm 10 (`corepack enable` picks the version from `package.json` → `packageManager`)
- Java 21+ for the Firestore emulator

## Commands

```bash
pnpm install
```

| Command                             | What                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm dev`                          | Emulators: page at http://127.0.0.1:5000, Emulator UI at http://127.0.0.1:4000 |
| `pnpm test`                         | All tests (Vitest per package + Firestore rules on the emulator)               |
| `pnpm test:rules`                   | Firestore rules tests only                                                     |
| `pnpm lint`                         | ESLint                                                                         |
| `pnpm typecheck`                    | `tsc --noEmit` per TS package                                                  |
| `pnpm check`                        | Landing checks (JS syntax, htmlhint, i18n keys) + infra script syntax          |
| `pnpm build`                        | Build TS packages                                                              |
| `pnpm format` / `pnpm format:check` | Prettier                                                                       |
| `pnpm export out.csv`               | Export waitlist sign-ups (see `infra/README.md`)                               |

Run one package: `pnpm --filter @rdvia/shared test`.

## CI/CD

- `.github/workflows/ci.yml` (reusable): `pnpm install --frozen-lockfile`, `prettier --check`, `turbo run lint typecheck check test build`.
- `firebase-hosting-pr.yml`: CI on every PR, then a Hosting preview channel (7 days).
- `firebase-hosting-merge.yml`: CI on push to `main`, then deploy Firestore rules and Hosting live.

Deploy settings, service account roles and secrets: [infra/README.md](infra/README.md).

## Docs

- [Architecture](docs/architecture.md): context diagram, data model, SLOs, environments
- [ADRs](docs/adr/): tooling, Firebase backend, provider interfaces
- [CLAUDE.md](CLAUDE.md): conventions for contributors and AI agents
