---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Monorepo with pnpm workspaces, Turborepo and strict TypeScript

## Context and problem statement

The repo will hold a static landing page, a React dashboard, Cloud Functions, pure TypeScript domain packages (scheduling, agent, channels, payments, i18n) and later an Expo app. They share types and must be tested and released together. Which workspace tooling and language baseline?

## Decision drivers

- One PR can change a domain package and its consumers atomically.
- Fast CI: only rebuild/retest what changed.
- Strict typing for domain code that handles bookings and money.
- Reproducible installs and a small supply-chain surface.
- Keep the landing page vanilla, with no build step (it is live and works).

## Considered options

- pnpm workspaces + Turborepo
- npm workspaces only
- Nx
- Yarn (Berry) workspaces

## Decision outcome

Chosen option: **pnpm workspaces + Turborepo**.

| Tool       | Version (pinned exactly)                                             | Notes                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node       | 24 LTS (`.nvmrc`, `engines >=24.12`, `engine-strict`)                | Tooling and CI. The Cloud Functions runtime is Node 24 too (ADR-0005).                                                                                       |
| pnpm       | 10.34.9 via `packageManager`                                         | Strict `node_modules` (no phantom deps). Install scripts are opt-in through `onlyBuiltDependencies` in `pnpm-workspace.yaml`.                                |
| Turborepo  | 2.11.14                                                              | Tasks: `build`, `typecheck`, `lint`, `check`, `test`. Local cache only.                                                                                      |
| TypeScript | 6.0.3                                                                | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, NodeNext. Not 7.x yet: `typescript-eslint` 8.74 supports `<6.1`. |
| ESLint     | 10 (flat config) + `typescript-eslint` strict/stylistic type-checked | `eslint:recommended` for plain JS.                                                                                                                           |
| Prettier   | 3.10                                                                 | Formatting only; `eslint-config-prettier` turns off conflicting rules.                                                                                       |
| Vitest     | 5.1                                                                  | One `vitest run` per package, so Turborepo caches tests per package.                                                                                         |

Workspace layout: `apps/*`, `packages/*`, `services/*`, `infra`. Internal packages are named `@rdvia/<name>`.

`apps/e2e` holds the Playwright smoke suite of the dashboard (tests only, run on the emulators, `@playwright/test` pinned exactly). It ships nothing.

The landing page (`apps/landing`) is a workspace package only for its `check` and `lint` tasks: no TypeScript, no bundler, no Prettier (it is in `.prettierignore`), so its served bytes never change because of tooling.

### Consequences

- Good, because `turbo run … --filter=…[origin/main]` can limit CI to affected packages once the repo grows.
- Good, because pnpm's strict resolution catches undeclared dependencies early (important for Cloud Functions deploys, which install from `package.json`).
- Bad, because Cloud Functions deploys from a pnpm workspace need care: `workspace:*` dependencies are not resolvable by the Functions build. Phase 1 must pick a packaging approach (for example bundling the function, or `pnpm deploy` to a pruned folder) and record it in an ADR.
- Bad, because Expo (Phase 5) has historically needed extra Metro configuration in pnpm monorepos. To be checked against Expo's monorepo guide at that time.

### Confirmation

CI (`.github/workflows/ci.yml`) runs `pnpm install --frozen-lockfile`, `prettier --check`, and `turbo run lint typecheck check test build` on every PR.

## Pros and cons of the options

### npm workspaces only

- Good, because zero extra tools.
- Bad, because no task graph or caching, and hoisting allows phantom dependencies.

### Nx

- Good, because rich generators, affected graph and plugins.
- Bad, because heavier and more opinionated than needed for about ten packages; more config to own.

### Yarn Berry

- Good, because Plug'n'Play is fast and strict.
- Bad, because PnP still trips up some tools (Firebase CLI, Expo); `nodeLinker: node-modules` removes most of its benefit over pnpm.

## More information

- Revisit pnpm 12 / TypeScript 7 once `typescript-eslint` supports TS 7.
- Remote caching (Vercel or self-hosted) only if CI time becomes a problem; it needs a token in GitHub Secrets.
