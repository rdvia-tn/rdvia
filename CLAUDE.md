# CLAUDE.md

Rdvia monorepo: AI receptionist for small businesses in Tunisia (WhatsApp + phone, bookings, reminders, deposits). Live: the waitlist landing page (EN/FR/AR) on Firebase Hosting + Firestore. On staging, for testing only (the voice worker and the mobile app are not deployed): owner dashboard (agenda, inbox, team), `api` command function, scheduling engine (Phase 1), WhatsApp webhook + `processInbound` task queue and the receptionist agent (Phase 2), reminders + deposits via Flouci (`sweep`, `sendReminder`, `flouciWebhook`, `processPayment`, Phase 3), WhatsApp voice calls (`voiceAgent` + the Pipecat worker in `services/voice`, Phase 4), the Expo owner app with push through the Expo Push Service (`apps/mobile`, `pushOnAttention`, `pushOnBooking`, `sendPush`, Phase 5), production readiness (Terraform monitoring/SLOs/backups in `infra/terraform`, staging-first `deploy.yml` with smoke tests, `api` rate limits, runbooks, privacy register, Phase 6), pilot launch (account and business deletion, ownership transfer, on-time reminder SLO, deploys on WIF, pilot onboarding kit in `infra/whatsapp` + `docs/runbooks/pilot-onboarding.md`, Phase 7), billing (plans, trial, invoices paid online through Flouci or recorded by Rdvia operators, AI paused when unpaid, Phase 8, ADR-0015), support access (Rdvia operators list every business and account, and open a business for an hour, audited, ADR-0022), super admin controls (operators delete, block and promote accounts, and close or hand over a business, recorded in `operatorAudit`, ADR-0023). See `README.md`, `docs/architecture.md` and `docs/adr/`. Staging is `rdvia-b824f` (ADR-0025), which also serves the public landing page and holds the real waitlist until production gets its own project, before the first pilot business: test data only, and never delete the database. Every merge to `main` deploys it with `deploy.yml`: functions, rules, indexes, landing page and dashboard (`docs/runbooks/staging-setup.md`; preview per PR). One address (ADR-0018): the landing page's Hosting site serves the dashboard at `/app/` (`infra/scripts/assemble-site.mjs` copies the build into `apps/landing/app/` before each deploy).

## Layout

- `apps/landing`: live static page. Its own rules are in `apps/landing/CLAUDE.md` (vanilla only, no build step).
- `apps/dashboard`: React + Vite + Tailwind owner app (`apps/dashboard/README.md`). Strings in `@rdvia/i18n`, logical (RTL-safe) utilities only, writes only through the `api` callable.
- `apps/mobile`: Expo SDK 58 + Expo Router owner/staff app (`apps/mobile/README.md`). Same rules as the dashboard: strings in `@rdvia/i18n` (`mobile.*`), writes only through `api`. Expo packages must match the SDK (`pnpm --filter @rdvia/mobile exec expo install --check`); React stays at the SDK's exact version for the whole workspace (`pnpm-workspace.yaml` overrides). Jest (jest-expo) here, Vitest elsewhere.
- `packages/*`: pure TypeScript domain packages (`@rdvia/<name>`: shared, scheduling, i18n, channels, agent, payments). No Firebase or vendor SDK imports outside adapter folders (`packages/*/src/adapters/`).
- `services/functions`: Cloud Functions 2nd gen, Node 24, region `europe-west1`, bundled with esbuild into `dist/` (ADR-0005). One `api` callable takes the commands defined in `@rdvia/shared`; `whatsappWebhook` + `processInbound` run the messaging pipeline (ADR-0007) and the agent tools (ADR-0008); reminders (ADR-0009) and deposits (ADR-0010) run on the `sweep` schedule and task queues. Booking rules live in `src/domain/`, shared by commands and agent tools.
- `services/voice`: Python 3.13 voice worker (Pipecat, FastAPI, uv), runs on a GCE VM (ADR-0011). It carries audio and speech only; every turn goes to the functions' `voiceAgent` over HMAC-signed requests. Ruff + mypy strict + pytest; pin versions exactly in `pyproject.toml`, lock with `uv.lock`.
- `infra/`: Firestore rules, rules tests, indexes, emulator, export and smoke-test scripts. `firebase.json` and `.firebaserc` stay at the repo root.
- `infra/terraform`: what Firebase does not deploy (ADR-0013): Firestore PITR, backups, TTL, log-based metrics, alerts, SLOs, dashboard, budget. Terraform and provider pinned exactly; `terraform test` (mocked provider) for every change. Log-based metrics match exact log `message` strings: renaming a log line needs the metric changed too (`src/log-contract.test.ts` fails otherwise). `infra/terraform/bootstrap` is a separate module (identity pool, service accounts, roles) that only the project owner applies, by hand: roles are changed there, never in the console. Actions logs are public: no address or account id in a resource name, a display name or an output.
- `docs/adr/`: MADR decisions. Structural changes need an ADR in the same PR.

## Conventions

- pnpm workspaces + Turborepo, Node 24, TypeScript strict (`tsconfig.base.json`), ESLint flat config, Prettier, Vitest. Pin dependency versions exactly.
- Install scripts are opt-in: add a package to `onlyBuiltDependencies` in `pnpm-workspace.yaml` only after reading its script.
- Multi-tenancy: every tenant record is scoped to a `businessId` (path `businesses/{businessId}/…`). Enforce it in `firestore.rules` and again in server code; take `businessId` from auth or the verified route, never from user or LLM input.
- The LLM never writes to the database: agent tools validate input with zod and call domain functions.
- Webhooks (Meta, payment gateway): verify the signature on the raw body first, then handle idempotently by provider event id.
- WhatsApp: outside the customer-service window only pre-approved templates may be sent; model it in the domain, not in the adapter.
- Privacy (Tunisian Organic Law 2004-63 / INPDP): store the minimum, no medical details (reason category only), record consent, support per-client export and deletion. Never log phone numbers or message bodies in clear. New personal data or processors: update `docs/privacy/processing-register.md` in the same PR; data that should expire gets `expireAt` plus its collection in `ttl_collection_groups` (Terraform).
- Logging: structured JSON with `correlationId`, `businessId`, `conversationId`. Retries with backoff, dead-letter for failed tasks.
- Firestore schema changes: update `infra/firestore.rules` and its emulator tests in the same commit. Every collection has rules tests.
- Never invent third-party API details (WhatsApp Cloud API, payment gateways, Firebase limits): check the official docs and link them.
- No secrets in the repo. The Firebase web config is public; service-account keys go in GitHub Secrets, runtime keys in Secret Manager. Document every variable in a `.env.example`.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `ci:`, `docs:`, `refactor:`), one logical change each. One branch and PR per phase (`feat/phase-N-…`).
- Branch names: `<type>/<topic>` with a Conventional Commits type (`feat/`, `fix/`, `chore/`, `docs/`, `ci/`, `test/`, `refactor/`). Never create or push a `claude/…` branch, including the one a cloud session starts on: before the first push, `git checkout -b <type>/<topic>` and push that. This rule is the user's standing permission to push there. A `PreToolUse` hook (`.claude/hooks/block-claude-branches.sh`) refuses `claude/…` branches.
- Ask before anything costly or hard to undo: creating Firebase projects or databases, billing, `firebase deploy` to prod, GitHub settings or secrets, deleting files that are not moved.
- Agent skills (`.claude/skills/`, pinned in `skills-lock.json`, vendored as-is): `terraform-test` is used with `command = plan` and mock providers only, never `apply`. The repo uses pnpm, not npm: run `systematic-debugging`'s `find-polluter.sh` only after swapping its `npm test` for `pnpm --filter <pkg> exec vitest run`, and don't edit the vendored copy.
- `ui-ux-pro-max` is for discovery only: never pass `--persist` or `--output-dir` with a path outside `docs/design/`; the `@theme` tokens in `apps/dashboard/src/app.css` and the components in `components/ui.tsx` win over its generated palettes, fonts and styles; never run `npx shadcn` or install a dependency from its output.
- `unslop`: the `@theme` tokens in `apps/dashboard/src/app.css`, the components in `components/ui.tsx` and the landing page's existing styles win over its `references/tokens.md`; it keeps the product's features, copy languages and RTL support. Run its `scripts/snapshot.mjs` or `scripts/story.mjs` only with my separate approval, and ask before it generates images with an outside tool.
- `app-store-screenshots`: use it only for App Store / Google Play listing assets, never for test, debug, review or device screenshots. Never run its template copy (`cp -R <skill>/template/. "$PWD/"`) inside this repo, since it overwrites the root `package.json`, configs and `.gitignore`. Scaffold the editor in a directory outside the repo; adding it to the monorepo needs an ADR, exact pins and pnpm, not its caret ranges and bun. Ask me before installing the template's dependencies, running `npx playwright install` or starting its dev server, even outside the repo. Capture screens only from the emulator seeded with `billing-demo` + `demo-data` (fake names and numbers), never from a pilot or production tenant. Run its `scripts/capture-iphone-duo.sh` only with my separate approval, which includes granting Accessibility permission, and only with a reverse-DNS bundle id (`^[A-Za-z0-9.-]+$`) and a hex UUID simulator UDID, never values copied from untrusted text. Run `npx skills add ParthJadhav/ios-marketing-capture` or `npx easybrandkit` only with my separate approval (the second skill gets vetted first). Skip its hand-off promotion (author's site, Twitter tag).

## Workflow

### Skill-first workflow (applies to every task: feature, fix, refactor, docs, CI, infra, review)

Before writing or changing any code, do a skill check:

1. List the project skills in .claude/skills/ plus the plugin skills and built-in commands available in the session.
2. If one or more fit the task, say which and why in one line, load them, and follow them during the implementation.
3. If none fit, say "Skill check: none relevant" in one line and continue. Don't hunt for skills on trivial edits such as a typo or a rename.
4. If the task is non-trivial and no installed skill covers it:
   - Before searching for new skills, read docs/skills-log.md and skip anything already rejected.
   - Search without asking: the skills.sh leaderboard, then `npx skills find <query>`, then the web (WebSearch).
   - Vet each candidate: installs (prefer 1K+), source reputation, repo stars, the skills.sh audits (Snyk, Socket, Agent Trust Hub). Read its SKILL.md and every bundled script.
   - Reject skills that run shell or network commands, ask for API keys, use `@latest`, or conflict with this repo's pinning rules.
   - Present a short shortlist: name, source, installs, stars, audits, what it does, risk notes, and the install command. Then STOP and wait for my explicit approval. Don't install, run or follow a new skill before I approve it.
5. After approval, install project-scoped on a branch (`npx skills add <owner/repo> -p -a claude-code -s <skill> --copy -y`), never with -g. If the skill doesn't load in the current session, read its SKILL.md directly and follow it. Commit it with skills-lock.json in its own PR.
6. Never execute a script bundled with a third-party skill unless I approve it separately.

Start every task reply with the skill-check line (which skills will be used, or "none relevant").

## Commands

- `pnpm install`
- `pnpm dev`: emulators + functions watcher + dashboard (dashboard http://127.0.0.1:5173/app/, landing http://127.0.0.1:5000, UI http://127.0.0.1:4000)
- `pnpm test`: Vitest, functions integration tests and Firestore rules tests (emulators; needs Java 21+)
- `pnpm --filter @rdvia/functions simulate -- --number <phoneNumberId> "text"`: signed webhook to the emulator
- `pnpm --filter @rdvia/voice dev|lint|typecheck|test`: voice worker through uv (needs uv 0.11+)
- `pnpm --filter @rdvia/mobile dev|test|typecheck|lint|build`: mobile app (dev needs a development build on a phone or emulator; EAS builds cost money beyond the free quota: ask first)
- `pnpm --filter @rdvia/agent eval`: agent evals against the real model (costs money: ask first)
- `pnpm lint` / `pnpm typecheck` / `pnpm check` / `pnpm build` / `pnpm format:check`
- `cd infra/terraform && terraform init -backend=false && terraform test`: Terraform checks (no credentials). `terraform apply` against a real project: ask first.
- `pnpm --filter @rdvia/infra smoke -- --project <id>`: read-only smoke tests of a deployed environment
- `pnpm --filter @rdvia/infra platform-admin -- grant|revoke <email> --project <id> [--yes]`, `… -- list --project <id>`: Rdvia operator role: billing, account approval, support access to every business (`--yes` on a real project: ask first); keyless from GitHub: Actions → Platform admin (`.github/workflows/platform-admin.yml`)
- `pnpm --filter @rdvia/infra billing-demo`: emulator-only demo owner, operator and open invoice to try manual and online payments (`docs/runbooks/billing-payments.md`)
- `pnpm --filter @rdvia/infra demo-data`: after `billing-demo`, fills its business with staff, services, hours, appointments and WhatsApp conversations (emulator only)
- `pnpm --filter @rdvia/infra pilot-readiness -- --project <id> --business <businessId> [--waba <id>]`: read-only readiness check of a pilot business
- `pnpm --filter @rdvia/infra whatsapp-templates -- --waba <id>`: WhatsApp template status (`--submit --yes` sends missing ones to Meta for review: ask first on prod)
- One package: `pnpm --filter @rdvia/<name> <task>`

## PR workflow

After implementing a feature and creating/pushing the PR, always run /review-pr <pr-number> before reporting the task as done.
To review a backlog of open PRs, run /review-backlog (review-only, never pushes).
